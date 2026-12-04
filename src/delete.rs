use crate::{
    config::{Loaded, flag, strarg},
    git::{git, remote},
    layout::{self, Repo},
};
use anyhow::{Context, Result, bail, ensure};
use clap::ArgMatches;
use std::{
    fs,
    io::IsTerminal,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Default)]
struct Tree {
    path: PathBuf,
    external: bool,
    locked: bool,
    prunable: bool,
    inspection_failed: bool,
    dirty: bool,
    detached: bool,
}
struct Evaluation {
    repo: Repo,
    trees: Vec<Tree>,
    unpushed: bool,
    stashes: usize,
    age: i64,
    origin: String,
}

fn inspect(p: &Path) -> Result<Vec<Tree>> {
    let root = p.canonicalize()?;
    let list = git(p, &["worktree", "list", "--porcelain", "-z"])?;
    ensure!(list.ends_with("\0\0"), "Cannot inspect worktrees");
    let mut out = vec![];
    let common = git(
        p,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )
    .ok();
    for (i, record) in list.trim_end_matches('\0').split("\0\0").enumerate() {
        let mut fields = record.split('\0');
        let path = PathBuf::from(
            fields
                .next()
                .and_then(|s| s.strip_prefix("worktree "))
                .context("Invalid worktree list")?,
        );
        if i == 0 && root != path {
            // A linked checkout owns only its own working directory.
            let record = list
                .trim_end_matches('\0')
                .split("\0\0")
                .find(|s| {
                    s.split('\0')
                        .next()
                        .is_some_and(|s| s.strip_prefix("worktree ").map(Path::new) == Some(&root))
                })
                .context("Checkout is absent from worktree list")?;
            out.push(inspect_one(
                &root,
                record.split('\0').skip(1),
                false,
                common.as_deref(),
            ));
            break;
        }
        let external = !path.starts_with(&root);
        out.push(inspect_one(&path, fields, external, common.as_deref()));
    }
    ensure!(!out.is_empty(), "Cannot inspect worktrees");
    Ok(out)
}
fn inspect_one<'a>(
    p: &Path,
    fields: impl Iterator<Item = &'a str>,
    external: bool,
    common: Option<&str>,
) -> Tree {
    let fields = fields.collect::<Vec<_>>();
    let mut tree = Tree {
        path: p.into(),
        external,
        locked: fields
            .iter()
            .any(|s| *s == "locked" || s.starts_with("locked ")),
        prunable: fields
            .iter()
            .any(|s| *s == "prunable" || s.starts_with("prunable ")),
        ..Tree::default()
    };
    if !tree.prunable {
        tree.inspection_failed = tree.inspect_checkout(&fields, common).is_err();
    }
    tree
}

impl Tree {
    fn inspect_checkout(&mut self, fields: &[&str], common: Option<&str>) -> Result<()> {
        let p = &self.path;
        ensure!(Path::new(&git(p, &["rev-parse", "--show-toplevel"])?) == p);
        ensure!(
            git(
                p,
                &["rev-parse", "--path-format=absolute", "--git-common-dir"]
            )? == common.context("Unknown owner")?
        );
        ensure!(fields.contains(&"detached") || fields.iter().any(|s| s.starts_with("branch ")));
        self.dirty = !git(p, &["status", "--porcelain", "--untracked-files=all"])?.is_empty();
        self.detached = fields.contains(&"detached")
            && !git(
                p,
                &["log", "HEAD", "--not", "--remotes", "-1", "--format=%H"],
            )?
            .is_empty();
        Ok(())
    }
}
fn evaluate(repo: Repo, cutoff: Option<i64>) -> Result<Option<Evaluation>> {
    let p = &repo.path;
    if git(p, &["rev-parse", "--is-inside-work-tree"])
        .ok()
        .as_deref()
        != Some("true")
    {
        return Ok(None);
    }
    let Ok(origin) = git(p, &["remote", "get-url", "origin"]) else {
        return Ok(None);
    };
    let last = git(p, &["log", "--branches", "-1", "--format=%ct"])
        .ok()
        .and_then(|s| s.parse::<i64>().ok());
    if cutoff.is_some_and(|c| last.is_none_or(|t| t > c)) {
        return Ok(None);
    }
    let trees = inspect(p)?;
    let stashes = git(p, &["stash", "list", "--format=%gd"])?.lines().count();
    let unpushed = trees.iter().any(|t| t.detached)
        || !git(
            p,
            &[
                "log",
                "--branches",
                "--not",
                "--remotes",
                "--format=%H",
                "-1",
            ],
        )?
        .is_empty();
    Ok(Some(Evaluation {
        repo,
        trees,
        unpushed,
        stashes,
        age: last.unwrap_or(0),
        origin,
    }))
}
impl Evaluation {
    fn details(&self) -> Vec<String> {
        let mut v = vec![];
        for t in &self.trees {
            let p = t.path.display();
            if t.prunable {
                v.push(format!("prunable worktree {p}; run git worktree prune"));
                continue;
            }
            if t.inspection_failed {
                v.push(format!("cannot inspect worktree {p}"));
                continue;
            }
            if t.external {
                v.push(format!("external worktree {p}"))
            }
            if t.dirty {
                v.push(format!("uncommitted changes in {p}"))
            }
            if t.detached {
                v.push(format!("unpushed detached HEAD in {p}"))
            }
        }
        v
    }
    fn local_gate(&self, a: &ArgMatches) -> Option<String> {
        let paths = |matches: fn(&Tree) -> bool| {
            self.trees
                .iter()
                .filter(|t| matches(t))
                .map(|t| t.path.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        };
        let locked = paths(|t| t.external && t.locked);
        if !locked.is_empty() {
            return Some(format!(
                "locked external worktree: {locked}. Unlock with git worktree unlock before removing it"
            ));
        }
        let failed = paths(|t| t.inspection_failed);
        if !failed.is_empty() {
            return Some(format!("cannot inspect worktree: {failed}"));
        }
        if let Some(tree) = self.trees.iter().find(|t| t.prunable) {
            return Some(format!(
                "prunable worktree {}; run git worktree prune",
                tree.path.display()
            ));
        }
        if !flag(a, "include-worktrees") {
            let external = paths(|t| t.external);
            if !external.is_empty() {
                return Some(format!("external worktree: {external}"));
            }
        }
        if !flag(a, "include-dirty") {
            let dirty = paths(|t| t.dirty);
            if !dirty.is_empty() {
                return Some(format!("uncommitted changes in {dirty}"));
            }
        }
        if self.unpushed && !flag(a, "include-unpushed") {
            return Some("unpushed commits".into());
        }
        if self.stashes > 0 && !flag(a, "include-stashed") {
            return Some(format!(
                "stashed work ({} stash{})",
                self.stashes,
                if self.stashes == 1 { "" } else { "es" }
            ));
        }
        None
    }
    fn check_remote(&self, ctx: &Loaded) -> Option<String> {
        let Ok(slug) = layout::parse(&self.origin) else {
            return Some("remote unreachable".into());
        };
        let Some(f) = ctx.cfg.forges.get(&self.repo.forge) else {
            return Some("unknown forge".into());
        };
        if !slug
            .host
            .as_ref()
            .is_some_and(|host| host.eq_ignore_ascii_case(&f.host))
        {
            return Some("remote unreachable".into());
        }
        match remote(f, &format!("{}/{}", slug.owner, slug.name), &self.origin) {
            Ok(Some(_)) => None,
            Ok(None) => Some("remote no longer exists".into()),
            Err(_) => Some("remote unreachable".into()),
        }
    }
    fn remove(&self, ctx: &Loaded, a: &ArgMatches) -> Result<()> {
        // Re-evaluate after confirmation. A user may have changed a checkout while the prompt was open.
        let current = layout::scan(ctx)?
            .repos
            .into_iter()
            .find(|r| {
                r.path == self.repo.path
                    && r.forge == self.repo.forge
                    && r.owner == self.repo.owner
                    && r.name == self.repo.name
            })
            .context("Repository moved or left the configured layout")?;
        let now = evaluate(current, None)?.context("Repository changed")?;
        if let Some(reason) = now.local_gate(a).or_else(|| now.check_remote(ctx)) {
            bail!("Kept {}: {reason}", self.repo.path.display())
        }
        for t in now.trees.iter().filter(|t| t.external) {
            let mut args = vec!["worktree", "remove"];
            if t.dirty && flag(a, "include-dirty") {
                args.push("--force");
            }
            args.extend(["--", t.path.to_str().context("Invalid worktree path")?]);
            git(&self.repo.path, &args)?;
        }
        fs::remove_dir_all(&self.repo.path)?;
        layout::invalidate()
    }
}
pub fn empties(ctx: &Loaded) -> Result<Vec<PathBuf>> {
    fn visit(p: &Path, d: usize, out: &mut Vec<PathBuf>) -> Result<bool> {
        if d > layout::MAX_DEPTH || p.join(".git").symlink_metadata().is_ok() {
            return Ok(false);
        }
        let Ok(entries) = fs::read_dir(p) else {
            return Ok(false);
        };
        let mut paths = vec![];
        for e in entries {
            let e = e?;
            if !e.file_type()?.is_dir() {
                return Ok(false);
            }
            paths.push(e.path());
        }
        paths.sort();
        let mut empty = true;
        for child in paths {
            empty &= visit(&child, d + 1, out)?;
        }
        if empty {
            out.push(p.into());
        }
        Ok(empty)
    }
    let mut out = vec![];
    for f in ctx.cfg.forges.values() {
        visit(&ctx.root()?.join(&f.dir), 0, &mut out)?;
    }
    Ok(out)
}
pub fn prune(ctx: &Loaded) -> Result<()> {
    for p in empties(ctx)? {
        let _ = fs::remove_dir(p);
    }
    Ok(())
}
fn confirm(a: &ArgMatches, prompt: &str) -> Result<bool> {
    if flag(a, "yes") {
        return Ok(true);
    }
    if !std::io::stdin().is_terminal() {
        eprintln!("Aborted — nothing deleted.");
        return Ok(false);
    }
    let answer: String = dialoguer::Input::new()
        .with_prompt(prompt)
        .interact_text()?;
    Ok(answer.trim() == "yes")
}
pub fn delete(ctx: &Loaded, a: &ArgMatches) -> Result<()> {
    let r = layout::parse(strarg(a, "slug").unwrap())?.resolve(ctx)?;
    ensure!(
        r.path.join(".git").exists(),
        "No local repo at {}",
        r.path.display()
    );
    let e = evaluate(r, None)?.context("Refusing to delete a repository without an origin")?;
    println!("{}  {}", e.repo.qualified(), e.repo.path.display());
    let mut details = e.details();
    if e.unpushed {
        let branches = git(
            &e.repo.path,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        )?;
        let branches = branches
            .lines()
            .filter(|b| {
                git(
                    &e.repo.path,
                    &["log", b, "--not", "--remotes", "-1", "--format=%H"],
                )
                .is_ok_and(|s| !s.is_empty())
            })
            .collect::<Vec<_>>();
        details.push(if branches.is_empty() {
            "unpushed commits".into()
        } else {
            format!("unpushed commits on {}", branches.join(", "))
        });
    }
    if e.stashes > 0 {
        details.push(format!(
            "{} stash{}",
            e.stashes,
            if e.stashes == 1 { "" } else { "es" }
        ));
    }
    let blocker = e.check_remote(ctx).or_else(|| e.local_gate(a));
    details.retain(|d| {
        !blocker.as_ref().is_some_and(|b| {
            b == d
                || (d.starts_with("cannot inspect worktree ")
                    && b.starts_with("cannot inspect worktree: "))
                || (d.starts_with("external worktree ") && b.starts_with("external worktree: "))
        })
    });
    if !details.is_empty() {
        println!("  worktree and local state: {}", details.join("; "));
    }
    println!();
    if let Some(r) = blocker {
        bail!("Refusing to delete — {r}.")
    }
    if flag(a, "dry-run") {
        eprintln!("Dry run — nothing deleted.");
        return Ok(());
    }
    if confirm(
        a,
        &format!("Type \"yes\" to delete {} locally", e.repo.slug()),
    )? {
        e.remove(ctx, a)?;
        prune(ctx)?;
    }
    Ok(())
}
pub fn cleanup(ctx: &Loaded, a: &ArgMatches) -> Result<()> {
    let days = strarg(a, "days").unwrap_or("365").parse::<u32>()?;
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)?
        .as_secs() as i64;
    let mut candidates = vec![];
    let mut kept = vec![];
    let repos = layout::matches(layout::cached(ctx, !flag(a, "no-cache"))?, a, None);
    let results = crate::git::parallel(&repos, 10, |r| -> Result<_> {
        Ok(
            evaluate(r.clone(), Some(now - i64::from(days) * 86400))?.map(|e| {
                let reason = e.local_gate(a).or_else(|| e.check_remote(ctx));
                (e, reason)
            }),
        )
    });
    let mut failures = vec![];
    for (repo, result) in repos.iter().zip(results) {
        match result {
            Ok(Some((e, Some(reason)))) => kept.push((e, reason)),
            Ok(Some((e, None))) => candidates.push(e),
            Ok(None) => {}
            Err(error) => failures.push((repo, error)),
        }
    }
    candidates.sort_by_key(|e| e.age);
    kept.sort_by_key(|(e, _)| e.age);
    if !candidates.is_empty() {
        println!(
            "{} repo(s) eligible for cleanup (idle {days}+ days, remote exists)\n",
            candidates.len()
        );
        for e in &candidates {
            let mut details = e.details();
            if e.unpushed {
                details.push("unpushed".into());
            }
            if e.stashes > 0 {
                details.push(format!("stashed:{}", e.stashes));
            }
            let flags = if details.is_empty() {
                String::new()
            } else {
                format!("  {}", details.join(" "))
            };
            println!(
                "  {}  {}d idle{flags}  {}",
                e.repo.qualified(),
                (now - e.age) / 86400,
                e.repo.path.display()
            );
        }
        println!();
    }
    if !kept.is_empty() {
        println!("{} idle repo(s) kept (not safe to delete):", kept.len());
        for (e, mut reason) in kept {
            if !reason.starts_with("cannot inspect worktree: ") {
                for tree in e.trees.iter().filter(|t| t.inspection_failed) {
                    reason.push_str(&format!(
                        "; cannot inspect worktree {}",
                        tree.path.display()
                    ));
                }
            }
            println!(
                "  {}  {}d idle — {reason}",
                e.repo.qualified(),
                (now - e.age) / 86400
            );
        }
        println!();
    }
    if !failures.is_empty() {
        println!("{} repo(s) kept (evaluation failed):", failures.len());
        for (repo, error) in failures {
            println!("  {} — {error}", repo.qualified());
        }
        println!();
    }
    if flag(a, "dry-run") {
        let dirs = empties(ctx)?;
        if !dirs.is_empty() {
            println!("{} empty folder(s) would be removed:", dirs.len());
            for p in dirs {
                println!("  {}", p.display())
            }
            println!();
        }
        eprintln!(
            "{}",
            if candidates.is_empty() {
                "Nothing to delete."
            } else {
                "Dry run — nothing deleted."
            }
        );
        return Ok(());
    }
    if !candidates.is_empty() && !confirm(a, "Type \"yes\" to delete these repositories locally")? {
        return Ok(());
    }
    for e in candidates {
        e.remove(ctx, a)?;
    }
    prune(ctx)
}
