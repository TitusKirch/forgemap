"""Build the parity corpus in a new directory, without consulting user configuration."""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys


def create(base):
    base = base.resolve()
    base.mkdir(exist_ok=False)
    root = base / "repos"
    home = base / "home"
    home.mkdir()
    env = {"HOME": str(home), "PATH": os.defpath, "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_AUTHOR_NAME": "Fixture", "GIT_COMMITTER_NAME": "Fixture",
           "GIT_AUTHOR_EMAIL": "fixture@example.invalid", "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
           "GIT_AUTHOR_DATE": "2018-01-02T03:04:05Z", "GIT_COMMITTER_DATE": "2018-01-02T03:04:05Z"}

    def git(path, *args):
        return subprocess.check_output(["git", "-C", path, *args], env=env, text=True).strip()

    seed = base / "seed"
    seed.mkdir()
    git(seed, "init", "-q", "-b", "main")
    git(seed, "commit", "-q", "--allow-empty", "-m", "Fixture")
    git(seed, "update-ref", "refs/remotes/origin/main", "HEAD")
    git(seed, "config", "branch.main.remote", "origin")
    git(seed, "config", "branch.main.merge", "refs/heads/main")
    forges = {
        "github": {"type": "github", "host": "github.com", "dir": "comGithub"},
        "lab": {"type": "gitlab", "host": "gitlab.example", "dir": "lab"},
        "local": {"type": "git", "host": "git.example", "dir": "local"}
    }
    config = base / "forgemap.config.json"
    config.write_text(json.dumps({"root": str(root), "forges": forges, "defaultForge": "github"}))
    rows = []
    features = ["old-name", "worktrees", "prunable", "Case", "case", "dirty", "unpushed", "stashed", "locked", "detached", "nested-dirty", "gone", "unreachable", "offline"]
    for i in range(199):
        alias = "github" if i < 68 else "lab" if i < 140 else "local"
        forge = forges[alias]
        owner = "tools" if alias == "github" else f"group/sub{i % 4}/tools"
        name = features[i] if i < len(features) else f"project-{i:03}"
        slug = f"{owner}/{name}"
        path = root / forge["dir"] / slug
        shutil.copytree(seed, path)
        remote = f"{owner}/renamed" if i == 0 else slug
        git(path, "remote", "add", "origin", f"git@{forge['host']}:{remote}.git")
        if name == "worktrees":
            linked = path.parent / "linked"
            git(path, "worktree", "add", "-q", "--detach", linked)
            git(path, "worktree", "add", "-q", "--detach", base / "external")
            rows.append([alias, "tools/linked"])
            branch = "tools/A.branches/topic"
            git(path, "worktree", "add", "-q", "--detach", root / forge["dir"] / branch)
            rows.append([alias, branch])
        elif name in {"locked", "offline"}:
            checkout = base / f"{name}-checkout"
            git(path, "worktree", "add", "-q", "--detach", checkout)
            if name == "offline":
                git(path, "worktree", "lock", "--reason", "on an unmounted drive", checkout)
                shutil.rmtree(checkout)
            else:
                git(path, "worktree", "lock", checkout)
        elif name == "detached":
            checkout = base / "detached-checkout"
            git(path, "worktree", "add", "-q", "--detach", checkout)
            git(checkout, "commit", "-q", "--allow-empty", "-m", "Unpushed detached work")
        elif name == "nested-dirty":
            checkout = path / "nested-checkout"
            git(path, "worktree", "add", "-q", "--detach", checkout)
            (checkout / "local-work").touch()
        elif name == "prunable":
            stale = base / "stale-registration"
            git(path, "worktree", "add", "-q", "--detach", stale)
            shutil.rmtree(stale)
        elif name == "dirty":
            (path / "local-work").touch()
        elif name == "unpushed":
            git(path, "commit", "-q", "--allow-empty", "-m", "Local commit")
        elif name == "stashed":
            (path / "local-work").touch()
            git(path, "stash", "push", "-qu")
        rows.append([alias, slug])
    (root / "lab/group/plain-directory").mkdir()
    # Exercise the scan boundary separately from the checkout used for the move rehearsal.
    (root / "comGithub/tools/dirty/nested/.git").mkdir(parents=True)
    old = str(root / "comGithub/tools/old-name")
    claude = home / ".claude/projects" / re.sub("[^a-zA-Z0-9]", "-", old)
    claude.mkdir(parents=True)
    (claude / "fixture.jsonl").write_text(json.dumps({"cwd": old}) + "\n")
    (home / ".claude.json").write_text(json.dumps({"projects": {old: {}}}))
    codex = home / ".codex"
    sessions = codex / "sessions/2020/01/01"
    sessions.mkdir(parents=True)
    (sessions / "rollout-fixture.jsonl").write_text(json.dumps({"type": "session_meta", "payload": {"cwd": old}}) + "\n")
    (codex / "config.toml").write_text(f'[projects."{old}"]\ntrust_level = "trusted"\n')
    with sqlite3.connect(codex / "state_5.sqlite") as db:
        db.execute("create table threads (cwd text, sandbox_policy text)")
        db.execute("insert into threads values (?, ?)", (old, "{}"))
    cache = home / ".cache/forgemap"
    cache.mkdir(parents=True)
    digest = hashlib.sha1(str(root).encode()).hexdigest()[:16]
    (cache / f"scan-{digest}.json").write_text(json.dumps({"writtenAt": 0, "fingerprint": "expired", "repos": []}))
    (base / "manifest.json").write_text(json.dumps(rows, indent=2))
    return config


if __name__ == "__main__":
    print(create(Path(sys.argv[1])))
