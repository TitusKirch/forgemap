use crate::{
    config::{Forge, Loaded, flag, print_json, strarg},
    layout::{self, Repo},
};
use anyhow::{Context, Result, bail, ensure};
use clap::ArgMatches;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

/// Read independent repository state concurrently while retaining scan order in reports.
pub fn parallel<T: Sync, U: Send>(
    items: &[T],
    workers: usize,
    f: impl Fn(&T) -> U + Sync,
) -> Vec<U> {
    let size = items.len().div_ceil(workers.max(1)).max(1);
    std::thread::scope(|scope| {
        let jobs: Vec<_> = items
            .chunks(size)
            .map(|chunk| scope.spawn(|| chunk.iter().map(&f).collect::<Vec<_>>()))
            .collect();
        jobs.into_iter()
            .flat_map(|job| job.join().expect("repository worker panicked"))
            .collect()
    })
}

pub fn current_checkout() -> Result<PathBuf> {
    let mut path = std::env::current_dir()?;
    let ascent = git(&path, &["rev-parse", "--show-cdup"])?;
    // Git may step over a broken .git directory on its way to a valid parent.
    // Bind to the first marker within its discovery range, including gitfiles.
    for _ in Path::new(&ascent).components() {
        match path.join(".git").symlink_metadata() {
            Ok(_) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                path.pop();
            }
            Err(e) => return Err(e.into()),
        }
    }
    Ok(path)
}

/// Limit repository discovery to the selected checkout while retaining Git's ownership checks.
pub fn in_checkout<T>(path: &Path, run: impl FnOnce(&mut Command) -> Result<T>) -> Result<T> {
    let root = path
        .canonicalize()
        .with_context(|| format!("Cannot resolve checkout {}", path.display()))?;
    let parent = root.parent().unwrap_or(&root);
    let alias_dir;
    let ceiling = match std::env::join_paths([parent]) {
        Ok(value) => value,
        Err(_) => {
            use std::os::unix::fs::{PermissionsExt, symlink};
            // Git splits the list before resolving symlinks. Give this parent
            // a separator-free name and retain it until Git exits.
            let tmp = std::env::temp_dir();
            let base = if tmp.is_absolute() && std::env::join_paths([&tmp]).is_ok() {
                &tmp
            } else {
                Path::new("/tmp")
            };
            alias_dir = tempfile::Builder::new()
                .permissions(fs::Permissions::from_mode(0o700))
                .tempdir_in(base)
                .context("Cannot create a private directory for Git discovery")?;
            let alias = alias_dir.path().join("parent");
            symlink(parent, &alias).context("Cannot link the Git discovery ceiling")?;
            alias.into_os_string()
        }
    };
    run(Command::new("git")
        .current_dir(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_COMMON_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_DISCOVERY_ACROSS_FILESYSTEM")
        .env("GIT_CEILING_DIRECTORIES", ceiling))
}

pub fn checkout_git(path: &Path, args: &[&str]) -> Result<String> {
    in_checkout(path, |command| git_output(command, path, args))
}

pub fn git(p: &Path, args: &[&str]) -> Result<String> {
    git_output(Command::new("git").current_dir(p), p, args)
}

fn git_output(command: &mut Command, p: &Path, args: &[&str]) -> Result<String> {
    let out = command.env("GIT_OPTIONAL_LOCKS", "0").args(args).output()?;
    if !out.status.success() {
        if out.stderr.starts_with(b"fatal: detected dubious ownership") {
            bail!("Git refused {} because of dubious ownership", p.display());
        }
        bail!("git {} failed in {}", args[0], p.display());
    }
    Ok(String::from_utf8(out.stdout)?
        .trim_end_matches(['\r', '\n'])
        .to_string())
}
pub fn adapter(f: &Forge) -> Result<Command> {
    let mut c = match f.kind.as_str() {
        "github" => {
            let mut cmd = Command::new("gh");
            cmd.env("GH_HOST", &f.host);
            cmd
        }
        "gitlab" => {
            let mut cmd = Command::new("glab");
            cmd.env("GITLAB_HOST", &f.host);
            cmd
        }
        "git" => Command::new("git"),
        _ => bail!("Forge type {} has no adapter. Use type: git.", f.kind),
    };
    c.env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -oBatchMode=yes -oConnectTimeout=5");
    Ok(c)
}
/// Network commands must finish even when an SSH helper is hung. Temporary
/// output files also avoid a full pipe blocking the child before it exits.
pub(crate) fn network(command: &mut Command) -> std::io::Result<Output> {
    use std::{
        io::{Read, Seek},
        os::unix::process::CommandExt,
        time::{Duration, Instant},
    };
    let mut stdout = tempfile::tempfile()?;
    let mut stderr = tempfile::tempfile()?;
    let mut child = command
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(stdout.try_clone()?)
        .stderr(stderr.try_clone()?)
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(30);
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        if Instant::now() >= deadline {
            // The unreaped child owns this group, including any ssh/credential helper.
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            child.wait()?;
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    stdout.rewind()?;
    stderr.rewind()?;
    let mut out = Vec::new();
    let mut err = Vec::new();
    stdout.read_to_end(&mut out)?;
    stderr.read_to_end(&mut err)?;
    Ok(Output {
        status,
        stdout: out,
        stderr: err,
    })
}
pub fn remote(f: &Forge, slug: &str, origin: &str) -> Result<Option<String>> {
    let mut cmd = adapter(f)?;
    match f.kind.as_str() {
        "github" => cmd.args(["api", &format!("repos/{slug}"), "--jq", ".full_name"]),
        "gitlab" => cmd.args([
            "api",
            &format!(
                "projects/{}",
                url::form_urlencoded::byte_serialize(slug.as_bytes()).collect::<String>()
            ),
        ]),
        _ => cmd.args(["ls-remote", "--", origin]),
    };
    let out = network(&mut cmd)?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).to_lowercase();
        if err.contains("404") || err.contains("not found") {
            return Ok(None);
        }
        bail!("remote unreachable")
    }
    let canonical = match f.kind.as_str() {
        "github" => String::from_utf8(out.stdout)?.trim().to_owned(),
        "gitlab" => serde_json::from_slice::<Value>(&out.stdout)?["path_with_namespace"]
            .as_str()
            .context("missing GitLab project path")?
            .to_owned(),
        _ => slug.to_owned(),
    };
    layout::parse(&canonical)?;
    Ok(Some(canonical))
}
/// A single path on stdout is also the shell wrapper's destination.
fn write_clone_path(ctx: &Loaded, repo: &Repo) -> Result<()> {
    let path = &repo.path;
    // From the checkout root, --show-prefix adds an empty line after "true".
    let location = checkout_git(
        path,
        &["rev-parse", "--is-inside-work-tree", "--show-prefix"],
    );
    ensure!(
        path.join(".git").exists() && location.is_ok_and(|value| value == "true"),
        "{} is not a checkout",
        path.display()
    );
    let origin = checkout_git(path, &["remote", "get-url", "origin"])?;
    let remote = layout::resolve_remote(ctx, &origin, Some(&repo.forge))?;
    ensure!(
        remote.identity(ctx) == repo.identity(ctx),
        "Origin at {} does not match {}",
        path.display(),
        repo.qualified()
    );
    layout::write_path(path)
}

// Keep the API on the configured forge while Git uses the chosen SSH account.
// Git saves the URL it was passed, so clone restores the original alias afterward.
fn alias_clone_target(
    cmd: &mut Command,
    forge: &Forge,
    prefix: &str,
    slug: &str,
) -> Result<String> {
    let (endpoint, sources) = match forge.kind.as_str() {
        "github" => {
            let web = url::Url::parse(&format!("https://{}", forge.host))?;
            let hostname = web.host_str().context("Missing forge hostname")?;
            (
                web.to_string(),
                vec![web.to_string(), format!("git@{hostname}:")],
            )
        }
        // glab only recognises the git@ form of SCP syntax. Give it an SSH
        // URL, then let Git use the original SCP path relative to the login home.
        "gitlab" if prefix.ends_with(':') && !prefix.starts_with("git@") => {
            let authority = prefix.trim_end_matches(':');
            let host = authority.rsplit('@').next().unwrap_or(authority);
            let endpoint = format!("ssh://{host}/");
            (endpoint.clone(), vec![endpoint])
        }
        _ => return Ok(format!("{prefix}{slug}.git")),
    };
    let count = std::env::var("GIT_CONFIG_COUNT")
        .unwrap_or_else(|_| "0".into())
        .parse::<usize>()?;
    let total = count
        .checked_add(sources.len())
        .context("Invalid Git configuration count")?;
    cmd.env("GIT_CONFIG_COUNT", total.to_string());
    for (i, source) in sources.iter().enumerate() {
        cmd.env(
            format!("GIT_CONFIG_KEY_{}", count + i),
            format!("url.{prefix}.insteadOf"),
        )
        .env(format!("GIT_CONFIG_VALUE_{}", count + i), source);
    }
    Ok(format!("{endpoint}{slug}.git"))
}

fn alias_prefix(input: &str) -> Result<String> {
    if input.trim().starts_with("ssh://") {
        let mut url = url::Url::parse(input.trim())?;
        let _ = url.set_password(None);
        url.set_query(None);
        url.set_fragment(None);
        url.set_path("/");
        Ok(url.into())
    } else {
        let (authority, _) = input
            .trim()
            .split_once(':')
            .context("Missing SSH authority")?;
        Ok(format!("{authority}:"))
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum CloneMode {
    Single,
    Batch,
    Discovery,
}

pub fn clone_one(ctx: &Loaded, s: &str, protocol: Option<&str>, mode: CloneMode) -> Result<()> {
    let parsed = layout::parse(s)?;
    let r = parsed.resolve(ctx)?;
    let f = &ctx.cfg.forges[&r.forge];
    let ssh_alias = parsed
        .ssh_alias(f)
        .filter(|_| parsed.alias.as_ref() != Some(&r.forge));
    ensure!(
        ssh_alias.is_none() || protocol != Some("https"),
        "--https cannot be used with an SSH alias"
    );
    if mode == CloneMode::Discovery {
        layout::check_clone_ancestors(ctx, &r)?;
    }
    if r.path.exists() {
        ensure!(
            mode != CloneMode::Discovery || r.path.join(".git").symlink_metadata().is_ok(),
            "Clone destination is occupied: {}",
            r.path.display()
        );
        if mode == CloneMode::Single {
            write_clone_path(ctx, &r)?;
        }
        eprintln!("Already cloned at {}", r.path.display());
        return Ok(());
    }
    let protocol = protocol
        .or(f.protocol.as_deref())
        .or(ctx.cfg.protocol.as_deref());
    let slug = r.slug();
    let prefix = ssh_alias.map(|_| alias_prefix(s)).transpose()?;
    let alias_url = prefix.as_ref().map(|p| format!("{p}{slug}.git"));
    let mut c = adapter(f)?;
    let target = if let Some(prefix) = &prefix {
        alias_clone_target(&mut c, f, prefix, &slug)?
    } else {
        match protocol {
            Some("https") => format!("https://{}/{slug}.git", f.host),
            Some("ssh") => format!("git@{}:{slug}.git", f.host.split(':').next().unwrap()),
            None if f.kind == "git" => {
                format!("git@{}:{slug}.git", f.host.split(':').next().unwrap())
            }
            None => slug,
            _ => bail!("Invalid clone protocol"),
        }
    };
    fs::create_dir_all(r.path.parent().unwrap())?;
    if f.kind != "git" {
        c.arg("repo");
    }
    ensure!(
        c.arg("clone")
            .arg(&target)
            .arg(&r.path)
            .stdout(Stdio::from(std::io::stderr()))
            .status()?
            .success(),
        "Clone failed"
    );
    if let Some(url) = alias_url
        && url != target
    {
        checkout_git(&r.path, &["remote", "set-url", "origin", &url])?;
    }
    layout::invalidate()?;
    eprintln!("Cloned {}", r.qualified());
    if mode == CloneMode::Single {
        write_clone_path(ctx, &r)?;
    }
    Ok(())
}

pub fn clone_repos(ctx: &Loaded, a: &ArgMatches) -> Result<()> {
    let mut failed = 0;
    let (slugs, mode, incomplete) = match a.get_many::<String>("slug") {
        Some(slugs) => {
            let mode = if slugs.len() == 1 {
                CloneMode::Single
            } else {
                CloneMode::Batch
            };
            (slugs.cloned().collect(), mode, false)
        }
        None => {
            let (slugs, incomplete) = crate::discovery::select(ctx, a)?;
            (slugs, CloneMode::Discovery, incomplete)
        }
    };
    let protocol = ["https", "ssh"].into_iter().find(|p| flag(a, p));
    for s in &slugs {
        let res = clone_one(ctx, s, protocol, mode);
        if let Err(e) = res {
            if mode == CloneMode::Discovery {
                eprintln!("{s}: {e}");
            } else {
                eprintln!("{e}");
            }
            failed += 1
        }
    }
    ensure!(failed == 0, "{failed} clone(s) failed");
    ensure!(!incomplete, "Repository discovery was incomplete");
    Ok(())
}
fn dirty(path: &Path) -> Result<bool> {
    Ok(!checkout_git(path, &["status", "--porcelain", "--untracked-files=normal"])?.is_empty())
}

pub fn status(r: &Repo) -> Result<Value> {
    let p = &r.path;
    let branch = checkout_git(p, &["branch", "--show-current"])?;
    let dirty = dirty(p)?;
    let stashes = checkout_git(p, &["stash", "list", "--format=%gd"])?
        .lines()
        .count();
    let counts = checkout_git(p, &["rev-list", "--left-right", "--count", "@{u}...HEAD"])
        .unwrap_or_default();
    let nums: Vec<u64> = counts
        .split_whitespace()
        .filter_map(|s| s.parse().ok())
        .collect();
    let last = checkout_git(p, &["log", "-1", "--format=%h|%cr"])
        .ok()
        .and_then(|v| {
            v.split_once('|')
                .map(|(sha, date)| json!({"sha":sha,"relativeDate":date}))
        });
    Ok(
        json!({"branch":if branch.is_empty(){"HEAD"}else{&branch},"detached":branch.is_empty()||branch=="HEAD","dirty":dirty,"ahead":nums.get(1).unwrap_or(&0),"behind":nums.first().unwrap_or(&0),"stashes":stashes,"lastCommit":last}),
    )
}
pub fn rows(ctx: &Loaded, a: &ArgMatches) -> Result<Vec<Repo>> {
    Ok(layout::matches(
        layout::cached(ctx, !flag(a, "no-cache"))?,
        a,
        strarg(a, "query"),
    ))
}
pub fn statuses(ctx: &Loaded, a: &ArgMatches) -> Result<()> {
    let mut results = vec![];
    let mut pretty = vec![];
    let mut has_dirty = false;
    let mut inspection_failed = false;
    let repos = rows(ctx, a)?;
    let states = parallel(&repos, 16, status);
    for (r, s) in repos.into_iter().zip(states) {
        let s = match s {
            Ok(state) => state,
            Err(error) => {
                inspection_failed = true;
                let message = error.to_string();
                results.push(json!({"forge":r.forge,"owner":r.owner,"repo":r.name,"localPath":r.path,"status":null,"error":message}));
                let line = format!("{}  {message}", r.name);
                pretty.push((r, line));
                continue;
            }
        };
        has_dirty |= s["dirty"] == true;
        let mut line = vec![r.name.clone()];
        let arrows = [("↑", "ahead"), ("↓", "behind")]
            .into_iter()
            .filter_map(|(arrow, k)| {
                s[k].as_u64()
                    .filter(|v| *v > 0)
                    .map(|v| format!("{arrow}{v}"))
            })
            .collect::<Vec<_>>()
            .join(" ");
        if !arrows.is_empty() {
            line.push(arrows)
        }
        line.push(if s["dirty"] == true { "●" } else { "✓" }.into());
        if s["stashes"] != 0 {
            line.push(format!("⚑{}", s["stashes"]));
        }
        line.push(s["branch"].as_str().unwrap().into());
        if let Some(sha) = s["lastCommit"]["sha"].as_str() {
            line.push(format!(
                "{sha} {}",
                s["lastCommit"]["relativeDate"].as_str().unwrap()
            ));
        }
        results.push(json!({"forge":r.forge,"owner":r.owner,"repo":r.name,"localPath":r.path,"status":s,"error":null}));
        pretty.push((r, line.join("  ")));
    }
    match strarg(a, "format").unwrap_or("pretty") {
        "json" => print_json(json!(results)),
        "pretty" => {
            if pretty.is_empty() {
                eprintln!("No repos to report on.")
            } else {
                layout::tree(&pretty)
            }
            Ok(())
        }
        _ => bail!("Invalid status format"),
    }?;
    ensure!(
        !inspection_failed,
        "Unable to inspect all selected repositories"
    );
    ensure!(!flag(a, "strict") || !has_dirty, "Dirty repositories found");
    Ok(())
}
fn sync_repo(repo: &Repo, slug: &str, pull: bool, dry_run: bool) -> Result<()> {
    if pull && dirty(&repo.path)? {
        if dry_run {
            println!("Would skip {slug} (dirty)");
        } else {
            eprintln!("{slug} — skipped (dirty)");
        }
        return Ok(());
    }

    let args: &[&str] = if pull {
        &["pull", "--ff-only"]
    } else {
        &["fetch", "--all", "--prune"]
    };
    if dry_run {
        if !pull {
            checkout_git(&repo.path, &["rev-parse", "--git-dir"])?;
        }
        println!("Would {} {slug}", args[0]);
        return Ok(());
    }

    in_checkout(&repo.path, |command| {
        let result = network(
            command
                .env("GIT_TERMINAL_PROMPT", "0")
                .env("GIT_SSH_COMMAND", "ssh -oBatchMode=yes -oConnectTimeout=5")
                .args(args),
        );
        ensure!(
            result.is_ok_and(|o| o.status.success()),
            "Failed to sync {slug}"
        );
        Ok(())
    })
}

pub fn sync(ctx: &Loaded, a: &ArgMatches) -> Result<()> {
    let repos = rows(ctx, a)?;
    let pull = flag(a, "pull");
    let dry_run = flag(a, "dry-run");
    let workers = if flag(a, "sequential") {
        1
    } else {
        strarg(a, "concurrency")
            .unwrap_or("4")
            .parse::<usize>()?
            .max(1)
    };
    let workers = workers.min(repos.len());
    let mut slug_counts = HashMap::new();
    for repo in &repos {
        *slug_counts
            .entry((&repo.owner, &repo.name))
            .or_insert(0usize) += 1;
    }
    let queue = std::sync::Mutex::new(repos.iter());
    let errors = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let Some(r) = queue.lock().unwrap().next() else {
                        break;
                    };
                    let slug = if slug_counts[&(&r.owner, &r.name)] > 1 {
                        r.qualified()
                    } else {
                        r.slug()
                    };
                    if let Err(error) = sync_repo(r, &slug, pull, dry_run) {
                        errors.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        eprintln!("{error}");
                    }
                }
            });
        }
    });
    ensure!(errors.into_inner() == 0, "Sync failed");
    Ok(())
}
pub fn success(r: std::io::Result<Output>) -> bool {
    r.is_ok_and(|o| o.status.success())
}
