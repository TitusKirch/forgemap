use crate::config::{flag, home, strarg};
use anyhow::{Context, Result, bail, ensure};
use clap::ArgMatches;
use std::{env, fs, path::Path};

pub const COMPLETE_ENV: &str = "FORGEMAP_COMPLETE";

fn completion(shell: &str, name: &str) -> Result<()> {
    if shell == "powershell" {
        print!(
            "{}",
            include_str!("../shell/completion.ps1").replace("FORGEMAP_WRAPPER", name)
        );
        return Ok(());
    }
    let shells = clap_complete::env::Shells::builtins();
    let adapter = shells.completer(shell).context("Unsupported shell")?;
    if shell == "zsh" {
        println!(
            "if [[ -o interactive ]] && (( ! $+functions[compdef] )); then autoload -Uz compinit && compinit; fi"
        );
        println!("if (( $+functions[compdef] )); then");
    }
    adapter.write_registration(
        COMPLETE_ENV,
        "forgemap",
        name,
        "forgemap",
        &mut std::io::stdout(),
    )?;
    if shell == "zsh" {
        println!("fi");
    }
    Ok(())
}

pub fn run(action: &str, a: &ArgMatches) -> Result<()> {
    let default = env::var("SHELL").unwrap_or_default();
    let shell = strarg(a, "shell").unwrap_or_else(|| {
        match Path::new(&default).file_name().and_then(|v| v.to_str()) {
            Some("bash") => "bash",
            Some("fish") => "fish",
            Some("pwsh" | "powershell" | "pwsh.exe" | "powershell.exe") => "powershell",
            None if cfg!(windows) || env::var_os("PSModulePath").is_some() => "powershell",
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
    let rc = match shell {
        "bash" => ".bashrc",
        "zsh" => ".zshrc",
        "fish" => ".config/fish/config.fish",
        "powershell" => "",
        _ => bail!("Unsupported shell"),
    };
    if !flag(a, "install") {
        if action == "completion" {
            completion(shell, name)?;
        } else {
            let wrapper = if shell == "fish" {
                include_str!("../shell/wrapper.fish")
            } else if shell == "powershell" {
                include_str!("../shell/wrapper.ps1")
            } else {
                include_str!("../shell/wrapper.bash")
            };
            print!("{}", wrapper.replace("FORGEMAP_WRAPPER", name));
            completion(shell, name)?;
        }
        return Ok(());
    }
    let file = if shell == "powershell" {
        powershell_profile()?
    } else {
        home()?.join(rc)
    };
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
        } else if shell == "powershell" {
            format!("forgemap {cmd} | Out-String | Invoke-Expression")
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

fn powershell_profile() -> Result<std::path::PathBuf> {
    for exe in ["pwsh", "powershell"] {
        let out = match std::process::Command::new(exe)
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
                   "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Console]::Write($PROFILE)"])
            .output()
        {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            result => result?,
        };
        ensure!(
            out.status.success(),
            "Cannot determine PowerShell profile with {exe}"
        );
        let file = std::path::PathBuf::from(String::from_utf8(out.stdout)?);
        ensure!(
            file.is_absolute(),
            "PowerShell returned an invalid profile path"
        );
        return Ok(file);
    }
    bail!("PowerShell is required to locate $PROFILE");
}
