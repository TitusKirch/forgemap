use std::{fs, process::Command};

#[test]
fn edit_host_preserves_yaml_comments_and_unrelated_quotes() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("forgemap.config.yaml");
    fs::write(&file, "# team layout\nroot: './repos'\ndefaultForge: lab\nforges:\n  lab:\n    type: gitlab\n    host: old.example # internal\n    dir: git\n").unwrap();
    let result = Command::new(env!("CARGO_BIN_EXE_forgemap"))
        .args(["forge", "edit", "lab", "--host", "new.example", "--config"])
        .arg(&file)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert_eq!(
        fs::read_to_string(file).unwrap(),
        "# team layout\nroot: './repos'\ndefaultForge: lab\nforges:\n  lab:\n    type: gitlab\n    host: new.example # internal\n    dir: git\n"
    );
}
