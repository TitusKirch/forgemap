mod agents;
mod cli;
use forgemap::config;
mod delete;
mod git;
mod import;
mod inspect;
mod install;
use forgemap::layout;
mod moves;
mod release;
mod self_update;
mod shell;
mod update_check;
mod update_files;
mod version;
mod worktrees;
const VERSION: &str = env!("FORGEMAP_VERSION");
use anyhow::{Result, bail};
use config::{Loaded, flag, strarg};
fn run() -> Result<()> {
    let m = cli::command().get_matches_from(std::env::args_os());
    let (cmd, a) = m.subcommand().unwrap();
    match cmd {
        "forge" => {
            let (action, a) = a.subcommand().unwrap();
            config::edit(action, a)
        }
        "delete" => delete::delete(&Loaded::load(a)?, a),
        "cleanup" => delete::cleanup(&Loaded::load(a)?, a),
        "move" => moves::run(&Loaded::load(a)?, a),
        "import" => import::run(a),
        "clone" => git::clone_repos(&Loaded::load(a)?, a),
        "status" if flag(a, "worktrees") => worktrees::collection(&Loaded::load(a)?, a, "status"),
        "status" => git::statuses(&Loaded::load(a)?, a),
        "sync" => git::sync(&Loaded::load(a)?, a),
        "validate" => inspect::validate(&Loaded::load(a)?, a),
        "info" => inspect::info(a),
        "config" => config::command(a),
        "cd" => bail!("Source the shell wrapper: eval \"$(forgemap shell-init)\""),
        "pick" if flag(a, "worktrees") => worktrees::collection(&Loaded::load(a)?, a, "pick"),
        "pick" => {
            let rows = layout::matches(
                layout::scan(&Loaded::load(a)?)?.repos,
                a,
                strarg(a, "query"),
            );
            layout::write_path(&layout::pick(&rows)?.path)
        }
        "worktree" => worktrees::run(&Loaded::load(a)?, a),
        "open" => {
            let r = layout::locate(&Loaded::load(a)?, strarg(a, "slug").unwrap(), true)?;
            let (cmd, path) = if let Ok(distro) = std::env::var("WSL_DISTRO_NAME") {
                (
                    "explorer.exe",
                    format!(
                        r"\\wsl$\{distro}{}",
                        r.path.display().to_string().replace('/', r"\")
                    ),
                )
            } else {
                (
                    if cfg!(target_os = "macos") {
                        "open"
                    } else {
                        "xdg-open"
                    },
                    r.path.display().to_string(),
                )
            };
            std::process::Command::new(cmd).arg(path).spawn()?;
            Ok(())
        }
        "completion" | "shell-init" => shell::run(cmd, a),
        "self-update" => std::process::exit(self_update::run(a)?),
        "list" if flag(a, "worktrees") => worktrees::collection(&Loaded::load(a)?, a, "list"),
        "list" => layout::list(&Loaded::load(a)?, a),
        "path" if flag(a, "cloned") => layout::write_path(&worktrees::path(
            &Loaded::load(a)?,
            strarg(a, "slug").unwrap(),
        )?),
        "path" => layout::write_path(
            &layout::locate(
                &Loaded::load(a)?,
                strarg(a, "slug").unwrap(),
                flag(a, "cloned"),
            )?
            .path,
        ),
        _ => bail!("Unknown command"),
    }
}
fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|a| a == update_check::WORKER) {
        if let Some(ticket) = args.next().and_then(|s| s.into_string().ok()) {
            update_check::refresh(&ticket);
        }
        return;
    }
    let result = run();
    update_check::after_run();
    if let Err(err) = result {
        eprintln!("{err:#}");
        std::process::exit(1)
    }
}
