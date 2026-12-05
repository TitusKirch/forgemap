use crate::config::{flag, home, strarg};
use anyhow::{Context, Result, bail, ensure};
use clap::ArgMatches;
use std::{env, fs, path::Path};

pub fn run(action: &str, a: &ArgMatches) -> Result<()> {
    let default = env::var("SHELL").unwrap_or_default();
    let shell = strarg(a, "shell").unwrap_or_else(|| {
        match Path::new(&default).file_name().and_then(|v| v.to_str()) {
            Some("bash") => "bash",
            Some("fish") => "fish",
            _ => "zsh",
        }
    });
    let name = strarg(a, "name").unwrap_or("forgemap");
    ensure!(
        !name.is_empty()
            && name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c)),
        "Invalid shell function name"
    );
    let (rc, completion) = match shell {
        "bash" => (".bashrc", include_str!("../shell/completion.bash")),
        "zsh" => (".zshrc", include_str!("../shell/completion.zsh")),
        "fish" => (
            ".config/fish/config.fish",
            include_str!("../shell/completion.fish"),
        ),
        _ => bail!("Unsupported shell"),
    };
    if !flag(a, "install") {
        if action == "completion" {
            print!("{completion}")
        } else {
            let wrapper = if shell == "fish" {
                include_str!("../shell/wrapper.fish")
            } else {
                include_str!("../shell/wrapper.bash")
            };
            print!("{}", wrapper.replace("FORGEMAP_WRAPPER", name));
        }
        return Ok(());
    }
    let file = home()?.join(rc);
    let existing = if file.exists() {
        fs::read_to_string(&file)?
    } else {
        String::new()
    };
    let label = if action == "completion" {
        "completion"
    } else {
        "shell"
    };
    let mut cleaned = existing.clone();
    for tag in [
        label,
        if label == "shell" {
            "shell-init"
        } else {
            label
        },
    ] {
        let end = format!("# <<< forgemap {tag} <<<");
        while let Some(i) = cleaned.find(&format!("# >>> forgemap {tag} >>>")) {
            let j = cleaned[i..]
                .find(&end)
                .context("Incomplete shell integration block")?;
            cleaned.replace_range(i..i + j + end.len(), "");
        }
    }
    let loader = |cmd: String| {
        if shell == "fish" {
            format!("forgemap {cmd} | source")
        } else {
            format!(r#"eval "$(forgemap {cmd})""#)
        }
    };
    let mut lines = vec![];
    if label == "shell" {
        let opt = if name == "forgemap" {
            String::new()
        } else {
            format!(" --name {name}")
        };
        lines.push(loader(format!("shell-init {shell}{opt}")));
    }
    lines.push(loader(format!("completion {shell}")));
    let mut next = cleaned.trim_end().to_string();
    if !next.is_empty() {
        next.push_str("\n\n")
    }
    next += &format!(
        "# >>> forgemap {label} >>>\n{}\n# <<< forgemap {label} <<<\n",
        lines.join("\n")
    );
    if next != existing {
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(&file, next)?;
    }
    eprintln!("Shell integration in {}", file.display());
    Ok(())
}
