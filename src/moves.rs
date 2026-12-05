use crate::{
    agents,
    config::{Loaded, flag, strarg},
    delete,
    git::{git, remote},
    layout::{self, Repo},
};
use anyhow::{Context, Result, bail, ensure};
use clap::ArgMatches;
use std::{env, fs, io::IsTerminal};

struct Plan {
    from: Repo,
    to: Repo,
    new_url: Option<String>,
}
fn plan(ctx: &Loaded, r: &Repo, check: bool) -> Result<Option<Plan>> {
    let origin = git(&r.path, &["remote", "get-url", "origin"]).context("no origin remote")?;
    let parsed = layout::parse(&origin)?;
    let mut to = parsed.resolve(ctx)?;
    let mut new_url = None;
    if check
        && let Ok(Some(slug)) = remote(&ctx.cfg.forges[&to.forge], &to.slug(), &origin)
        && slug != to.slug()
    {
        to = layout::parse(&format!("{}:{slug}", to.forge))?.resolve(ctx)?;
        let suffix = if origin.ends_with(".git") { ".git" } else { "" };
        new_url = Some(if origin.starts_with("git@") {
            format!(
                "{}:{slug}{suffix}",
                origin.split_once(':').context("Invalid origin")?.0
            )
        } else {
            let mut u = url::Url::parse(&origin)?;
            u.set_path(&format!("/{slug}{suffix}"));
            u.to_string()
        });
    }
    if r.path == to.path && new_url.is_none() {
        return Ok(None);
    }
    if r.path != to.path {
        ensure!(!to.path.starts_with(&r.path), "target lies inside the repo");
        ensure!(
            !to.path.exists(),
            "target already exists: {}",
            to.path.display()
        );
    }
    Ok(Some(Plan {
        from: r.clone(),
        to,
        new_url,
    }))
}
pub fn run(ctx: &Loaded, a: &ArgMatches) -> Result<()> {
    let all = flag(a, "all");
    let dry = flag(a, "dry-run");
    let repos = layout::scan(ctx)?.repos;
    let selected = match (all, strarg(a, "repo")) {
        (true, Some(_)) => bail!("Pass either a repo or --all"),
        (true, None) => repos,
        (false, Some(q)) => {
            let path = layout::locate(ctx, q, true)?.path;
            vec![
                repos
                    .into_iter()
                    .find(|r| r.path == path)
                    .context("No cloned repo found")?,
            ]
        }
        (false, None) => {
            let cwd = env::current_dir()?;
            vec![
                repos
                    .into_iter()
                    .find(|r| cwd.starts_with(&r.path))
                    .context("Not inside a cloned repo")?,
            ]
        }
    };
    let mut plans = vec![];
    for r in selected {
        if fs::read_to_string(r.path.join(".git"))
            .is_ok_and(|s| s.starts_with("gitdir: ") && s.contains("/worktrees/"))
        {
            if !all {
                println!("– {}  linked worktree — not moved by origin", r.qualified());
            }
            continue;
        }
        match plan(ctx, &r, !flag(a, "no-remote-check")) {
            Err(e) => {
                println!("! {}  {e}", r.qualified());
                if !all {
                    return Err(e);
                }
            }
            Ok(None) => {
                if !all {
                    println!("✓ {}  already where origin points", r.qualified());
                }
            }
            Ok(Some(p)) => {
                println!(
                    "{} → {}\n  {} → {}",
                    r.qualified(),
                    p.to.qualified(),
                    r.path.display(),
                    p.to.path.display()
                );
                if p.new_url.is_some() {
                    println!("  remote moved  origin → {}", p.to.qualified());
                }
                plans.push(p)
            }
        }
    }
    if plans.is_empty() {
        eprintln!("Nothing to move.");
        return Ok(());
    }
    if all && !dry && !flag(a, "yes") && !std::io::stdin().is_terminal() {
        bail!("Refusing to move without --yes: nobody to confirm.")
    }
    if all
        && !dry
        && !flag(a, "yes")
        && !dialoguer::Confirm::new()
            .with_prompt("Move these repos?")
            .default(false)
            .interact()?
    {
        return Ok(());
    }
    for p in plans {
        if !dry {
            if let Some(url) = p.new_url {
                git(&p.from.path, &["remote", "set-url", "origin", &url])?;
            }
            if p.from.path != p.to.path {
                fs::create_dir_all(p.to.path.parent().unwrap())?;
                ensure!(!p.to.path.exists(), "Target already exists");
                fs::rename(&p.from.path, &p.to.path)?;
                git(&p.to.path, &["worktree", "repair"])?;
            }
            layout::invalidate()?;
        }
        if flag(a, "agents") && p.from.path != p.to.path {
            if dry {
                println!("\n{} agents:", p.from.qualified());
            }
            agents::migrate(&p.from.path, &p.to.path, dry)?;
        }
    }
    if dry {
        eprintln!("Dry run — nothing moved.");
    } else {
        delete::prune(ctx)?;
    }
    Ok(())
}
