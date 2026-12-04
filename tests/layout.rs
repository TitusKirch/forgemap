use std::{fs, process::Command};
#[test]
fn nested_gitlab_web_url_and_first_git_marker() {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("lab/group/sub/tool");
    fs::create_dir_all(repo.join("nested/.git")).unwrap();
    fs::write(repo.join(".git"), "gitdir: fixture").unwrap();
    let cfg = dir.path().join("forgemap.config.json");
    fs::write(
        &cfg,
        r#"{"forges":{"work":{"type":"gitlab","dir":"lab","host":"lab.test"}}}"#,
    )
    .unwrap();
    for args in [
        vec![
            "path",
            "https://user:token@lab.test/group/sub/tool/-/issues/42",
        ],
        vec!["list", "--format", "path"],
    ] {
        let r = Command::new(env!("CARGO_BIN_EXE_forgemap"))
            .env("HOME", dir.path())
            .env("XDG_CACHE_HOME", dir.path().join("cache"))
            .args(args)
            .arg("--config")
            .arg(&cfg)
            .output()
            .unwrap();
        assert!(r.status.success(), "{}", String::from_utf8_lossy(&r.stderr));
        assert_eq!(
            String::from_utf8(r.stdout).unwrap(),
            format!("{}\n", repo.display())
        );
    }
    let nested = Command::new(env!("CARGO_BIN_EXE_forgemap"))
        .args(["path", "--cloned", "work:group/sub/tool/nested", "--config"])
        .arg(&cfg)
        .env("HOME", dir.path())
        .output()
        .unwrap();
    assert_eq!(nested.status.code(), Some(1));
    assert!(nested.stdout.is_empty());
}
