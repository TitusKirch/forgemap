mod agents;
mod cli;
mod config;
mod delete;
mod git;
mod import;
mod inspect;
mod layout;
mod moves;
mod shell;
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
        "status" => git::statuses(&Loaded::load(a)?, a),
        "sync" => git::sync(&Loaded::load(a)?, a),
        "validate" => inspect::validate(&Loaded::load(a)?, a),
        "info" => inspect::info(a),
        "config" => config::command(a),
        "cd" => bail!("Source the shell wrapper: eval \"$(forgemap shell-init)\""),
        "pick" => {
            let rows = layout::matches(
                layout::scan(&Loaded::load(a)?)?.repos,
                a,
                strarg(a, "query"),
            );
            layout::write_path(&layout::pick(&rows)?.path)
        }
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
        "self-update" => {
            bail!("Native updates are pending #151. Update this development build with git.")
        }
        "list" => layout::list(&Loaded::load(a)?, a),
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
    if let Err(err) = run() {
        eprintln!("{err:#}");
        std::process::exit(1)
    }
}
