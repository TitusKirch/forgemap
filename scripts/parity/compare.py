"""Measure both CLIs against one layout. Reports contain digests, never remote URLs or session contents."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import time
import tomllib

from fixture import create

QUERIES = ["project-080", "proj08", "tools", "cse", "old-name", "tools/Case", "nosuchrepository"]


@dataclass
class Result:
    code: int
    out: bytes
    err: bytes
    ms: float


def sha(data):
    return hashlib.sha256(data).hexdigest()


def cleanup_plan(r,side):
    # Compare every candidate, every kept repo and its first reason, and every empty directory.
    lines=[]
    for line in r.out.splitlines():
        if line.startswith(b"[info] "):
            continue
        if b" idle "+ "—".encode() in line:
            line=line.split(b"; ")[0]
            if (b"cannot inspect worktree" in line or b"prunable worktree" in line):
                line=line.split("—".encode())[0]+b"prunable registration"
            if b"uncommitted changes in " in line:
                line=line.split(b"uncommitted changes in ")[0]+b"uncommitted changes"
        lines.append(line)
    return b"\n".join(lines)

def delete_plan(result, side):
    # The release repeats worktree details in its diagnostics. Compare the repository,
    # decision and reason categories independently of the approved wording corrections.
    lines=result.out.splitlines()
    report=(result.out+b"\n"+result.err).lower()
    reasons=[]
    for category,terms in [
            ("prunable", [b"cannot inspect worktree", b"git worktree prune"]),
            ("locked", [b"locked external worktree"]), ("external", [b"external worktree"]),
            ("dirty", [b"uncommitted"]), ("unpushed", [b"unpushed"]), ("stashed", [b"stash"]),
            ("gone", [b"remote no longer exists"]), ("unreachable", [b"remote unreachable"])]:
        if any(term in report for term in terms):
            reasons.append(category)
    if "prunable" in reasons and "external" in reasons:
        reasons.remove("external")
    return b"\n".join([lines[0] if lines else b"", str(result.code).encode(), ",".join(reasons).encode()])


def linked_checkout(path, env):
    if not (path / ".git").is_file():
        return False
    result = subprocess.run(
        ["git", "-C", path, "rev-parse", "--path-format=absolute",
         "--show-toplevel", "--git-dir", "--git-common-dir"],
        env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
    locations = result.stdout.splitlines()
    if result.returncode or len(locations) != 3:
        return False
    top, git_dir, common = (Path(os.fsdecode(value)) for value in locations)
    if not top.samefile(path) or git_dir.parent != common / "worktrees":
        return False
    # Git records the reverse link here, including when a worktree uses relative paths.
    try:
        backlink = (git_dir / "gitdir").read_bytes().rstrip(b"\r\n")
        return (git_dir / os.fsdecode(backlink)).samefile(path / ".git")
    except OSError:
        return False


def depth_diagnostics(alias, owner):
    # S0's resolveSlug and the native layout check must both identify this owner.
    depth = len(owner.split("/"))
    reference = (f'Error: Forge "{alias}" (type github) does not support nested namespaces: '
                 f'"{owner}" has {depth} segments, expected 1.')
    native = f'Namespace {owner} exceeds the github namespace limit of 1'
    return reference.encode(), native.encode()


@dataclass
class PathCheck:
    args: list[str]
    path: Path
    diagnostics: tuple[bytes, bytes] | None = None
    ambiguity: bytes | None = None


def path_outcome(check, results):
    left, right = results
    if left.code != right.code or left.out != right.out:
        return "failed"
    if check.ambiguity is not None:
        if (left.code == 1 and not left.out and check.ambiguity in left.err
                and right.err.strip() == b"Multiple matching repos. Pass a qualified slug."):
            return "ambiguous"
    elif check.diagnostics is not None:
        if (left.code == 1 and not left.out
                and all(r.err.splitlines()[:1] == [reason]
                        for r, reason in zip(results, check.diagnostics))):
            return "depth rejection"
    elif left.code == 0 and left.out == os.fsencode(check.path) + b"\n":
        return "resolved"
    return "failed"


class Comparison:
    def __init__(self, ts, native, env, cwd):
        self.commands = [[shutil.which("node"), str(ts.resolve())], [str(native.resolve())]]
        self.env = env
        self.cwd = cwd
        self.failures = []
        self.rows = []

    def invoke(self, side, args):
        start = time.monotonic_ns()
        result = subprocess.run(self.commands[side] + list(map(str, args)), env=self.env, cwd=self.cwd,
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=300)
        return Result(result.returncode, result.stdout, result.stderr, (time.monotonic_ns()-start)/1e6)

    def check(self, name, args, expected=0, extract=lambda r, side: r.out):
        results = [self.invoke(side, args) for side in range(2)]
        bodies = [extract(r, side) for side, r in enumerate(results)]
        ok = bodies[0] == bodies[1] and results[0].code == results[1].code and (expected is None or results[0].code == expected)
        self.rows.append((name, ok, *(round(r.ms, 1) for r in results), *(sha(v) for v in bodies)))
        if not ok:
            self.failures.append(name)
        return results

    def info(self):
        def comparable(result, side):
            info = json.loads(result.out)
            assert result.out == (json.dumps(info, indent=2, ensure_ascii=False) + "\n").encode()
            command = Path(self.commands[side][-1])
            assert Path(info["binary"]["resolved"]).samefile(command)
            assert Path(info["binary"]["invoked"]).samefile(command)
            del info["binary"]  # Both paths were checked against this executable.
            if side == 0:
                assert info.pop("node").startswith("v")
                assert (Path(info["build"].pop("packageRoot")) / "package.json").is_file()
                assert info["build"].pop("reason")
            if side == 0:
                assert info.pop("version") == "0.14.0"
            else:
                manifest = Path(__file__).resolve().parents[2] / "Cargo.toml"
                assert info.pop("version") == tomllib.loads(manifest.read_text())["package"]["version"]
            return (json.dumps(info, indent=2, ensure_ascii=False) + "\n").encode()
        return json.loads(self.check("info --json (native paths checked)", ["info", "--json"], extract=comparable)[0].out)

    def run(self, synthetic):
        info = self.info()
        assert info["config"]["error"] is None
        root = Path(info["config"]["root"])
        spec = json.loads(self.invoke(0, ["config","show"]).out)["config"]
        for fmt in ["auto", "pretty", "path", "slug"]:
            listing = self.check("list "+fmt, ["list", "--format", fmt])
            if fmt == "path":
                paths = listing[0].out.decode().splitlines()
        self.check("status JSON", ["status","--format","json"])
        def validation(result, side):
            data = json.loads(result.out)
            if side == 1:
                # The Rust CLI also diagnoses origin-to-layout drift. Verify the
                # fixture's new finding, then compare every check S0 implemented.
                drift = [c for c in data["checks"] if c["name"] == "origin layout"]
                if synthetic:
                    source = root / "comGithub/tools/old-name"
                    target = source.with_name("renamed")
                    assert drift == [{"name": "origin layout", "severity": "warn",
                                      "message": f"{source}: folder disagrees with origin; expected {target}"}]
                data["checks"] = [c for c in data["checks"] if c["name"] != "origin layout"]
            return (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode()
        self.check("validate JSON", ["validate","--json"], expected=0 if synthetic else None, extract=validation)
        self.check("import offline JSON", ["import", root, "--format","json","--no-remote-check","--no-write-config"])
        if synthetic:
            manifest = json.loads((self.cwd / "manifest.json").read_text())
            expected_paths = [str(root / spec["forges"][alias]["dir"] / slug) for alias, slug in manifest]
            assert sorted(paths) == sorted(expected_paths)
        forms = []
        by_slug = {}
        for path in map(Path, paths):
            for alias, forge in spec["forges"].items():
                base = root / forge["dir"]
                if path.is_relative_to(base):
                    slug = path.relative_to(base).as_posix()
                    owner = slug.rsplit("/", 1)[0]
                    default = alias == spec["defaultForge"]
                    diagnostics = None
                    if default and forge["type"] == "github" and "/" in owner and linked_checkout(path, self.env):
                        diagnostics = depth_diagnostics(alias, owner)
                    by_slug.setdefault(slug, []).append((path, default, diagnostics))
                    host = forge["host"]
                    ssh_host = host.split(":")[0]
                    variants = [f"{alias}:{slug}", f"https://{host}/{slug}.git", f"http://{host}/{slug}",
                                f"git@{ssh_host}:{slug}.git", f"ssh://git@{ssh_host}:2222/{slug}.git"]
                    if forge["type"] == "gitlab":
                        variants.append(f"https://{host}/{slug}/-/issues/1")
                    if default:
                        variants.append(slug)
                    forms.extend(PathCheck(["path", variant], path, diagnostics) for variant in variants)
                    break
            else:
                raise ValueError("listed repository is outside every configured forge")

        for slug, candidates in by_slug.items():
            preferred = next((p for p, default, rejection in candidates if default and not rejection), None)
            ambiguity = None
            if len(candidates) > 1 and preferred is None:
                ambiguity = f'"{slug}" matches {len(candidates)} cloned repos:'.encode()
            for path, _, _ in candidates:
                forms.append(PathCheck(["path", "--cloned", slug], preferred or path, ambiguity=ambiguity))

        def compare_path(check):
            return path_outcome(check, [self.invoke(i, check.args) for i in range(2)])

        with ThreadPoolExecutor(max_workers=4) as pool:
            outcomes = list(pool.map(compare_path, forms))
        failed = outcomes.count("failed")
        print(f"\nPath forms matched: {len(forms)-failed}/{len(forms)} across {len(paths)} repositories.")
        print(f"Resolved: {outcomes.count('resolved')}; verified depth rejections: "
              f"{outcomes.count('depth rejection')}; verified ambiguities: {outcomes.count('ambiguous')}.")
        if failed:
            self.failures.append(f"{failed} path forms")
            if synthetic:
                self.failures.extend(str(form.args) for form, outcome in zip(forms, outcomes) if outcome == "failed")

        # The release writes consola's final info message on stdout. Rust places it on stderr.
        def plan_output(r,side):
            return b"".join(line for line in r.out.splitlines(keepends=True) if side or not line.startswith(b"[info] "))
        for agents in [False, True]:
            args=["move","--all","--dry-run","--no-remote-check"]
            if agents:
                args.append("--agents")
            result=self.check("move --dry-run"+(" --agents" if agents else ""),args,extract=plan_output)
            if agents and synthetic:
                for r in result:
                    assert b"1 session transcript(s)" in r.out and b"1 thread(s)" in r.out and b"claude" in r.out
        # The three approved worktree wording changes are checked separately from unchanged output.
        ordinary=["delete","github:tools/project-014","--dry-run"] if synthetic else None
        if ordinary:
            self.check("delete clean dry run",ordinary,extract=plan_output)
        if synthetic:
            self.worktree_cases()
        else:
            if forms:
                self.check("delete dry run",["delete",forms[0].args[1],"--dry-run"],expected=None,
                           extract=delete_plan)
            self.check("cleanup dry run",["cleanup","--dry-run"],expected=None,extract=cleanup_plan)
        columns = "top five" if synthetic else "hit count (up to five)"
        print(f"\n| Fixed query | v0.14.0 {columns} | Rust {columns} | Top-1 changed |\n|---|---|---|---|")
        for q in QUERIES:
            hits=[]
            for side in range(2):
                r=self.invoke(side,["list",q,"--limit","5","--format","slug"])
                assert r.code==0
                hits.append(r.out.decode().splitlines())
            if q in by_slug and hits[1][:1] != [q]:
                self.failures.append("exact fuzzy winner")
            cells = [(", ".join(rows) or "∅") if synthetic else len(rows) for rows in hits]
            print(f"| {q} | {cells[0]} | {cells[1]} | {'yes' if hits[0][:1]!=hits[1][:1] else 'no'} |")
        print("\n| Comparison | Match | TS ms | Rust ms | TS SHA-256 | Rust SHA-256 |\n|---|---|---:|---:|---|---|")
        for name,ok,ts_ms,rs_ms,left,right in self.rows:
            print(f"| {name} | {ok} | {ts_ms} | {rs_ms} | {left} | {right} |")
        print("\nMedian wall time across five fresh processes (ms, one libuv filesystem worker).")
        for args in [["list","--format","path"],["path",forms[0].args[-1]] if forms else ["info","--json"]]:
            medians=[statistics.median(self.invoke(i,args).ms for _ in range(5)) for i in range(2)]
            print(f"- {args[0]}: TS {medians[0]:.1f}, Rust {medians[1]:.1f}")
        if synthetic:
            self.apply_fixture_move(root)
        if self.failures:
            raise SystemExit("Parity failed: "+", ".join(self.failures))

    def apply_fixture_move(self, root):
        home=Path(self.env["HOME"])
        old=root/"comGithub/tools/old-name"
        new=root/"comGithub/tools/renamed"
        result=self.invoke(1, ["move","github:tools/old-name","--no-remote-check","--agents"])
        assert result.code==0 and not old.exists() and (new/".git").is_dir()
        assert list(json.loads((home/".claude.json").read_text())["projects"])==[str(new)]
        folder=next((home/".claude/projects").iterdir())
        assert folder.name.endswith("-renamed")
        assert json.loads((folder/"fixture.jsonl").read_text())["cwd"]==str(old)
        codex=home/".codex"
        transcript=next((codex/"sessions").rglob("*.jsonl"))
        assert json.loads(transcript.read_text())["payload"]["cwd"]==str(new)
        assert f'[projects."{new}"]' in (codex/"config.toml").read_text()
        with sqlite3.connect(codex/"state_5.sqlite") as db:
            assert db.execute("select cwd from threads").fetchall()==[(str(new),)]
        print("\nApplied fixture move verified in Git, Claude project state, and Codex TOML, JSONL and SQLite.")

    def worktree_cases(self):
        path = os.fsencode(self.cwd / "offline-checkout")
        locked = b"locked external worktree: " + path + b". Unlock with git worktree unlock before removing it"
        for repo,extra,code,needle in [
                ("worktrees",[],1,b"external worktree"),("worktrees",["--include-worktrees"],0,b"external worktree"),
                ("prunable",["--include-worktrees"],1,b"git worktree prune"),("linked",[],0,b""),
                ("locked",["--include-worktrees"],1,b"git worktree unlock"),
                ("offline",["--include-worktrees"],1,b"git worktree unlock"),
                ("detached",["--include-worktrees"],1,b"unpushed"),
                ("nested-dirty",[],1,b"uncommitted"),("gone",["--yes"],1,b"remote"),
                ("unreachable",["--include-dirty","--include-unpushed","--include-stashed","--include-worktrees"],1,b"unreachable"),
                ("dirty",[],1,b"uncommitted"),("unpushed",[],1,b"unpushed"),("stashed",[],1,b"stash")]:
            result=self.check("delete "+repo+" "+" ".join(extra),["delete","github:tools/"+repo,"--dry-run",*extra],code,delete_plan)
            assert needle in result[1].out+result[1].err
            assert b"permanently lost" not in result[1].out+result[1].err
            if repo=="offline":
                for r in result:
                    assert b"Refusing to delete " + "— ".encode() + locked in r.out + r.err
            if repo=="prunable":
                assert (result[1].out+result[1].err).count(b"git worktree prune")==1
        result=self.check("cleanup dry run",["cleanup","--dry-run","--no-cache"],extract=cleanup_plan)
        for r in result:
            offline = next(line for line in r.out.splitlines() if b"github:tools/offline " in line)
            assert locked in offline and b"cannot inspect worktree " + path in offline
            eligible = r.out.split(b"idle repo(s) kept")[0]
            assert b"github:tools/project-014 " in eligible and b"github:tools/offline " not in eligible
        assert b"git worktree prune" in result[1].out
        assert b"eligible for cleanup" in result[1].out


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--ts",type=Path,required=True)
    parser.add_argument("--rust",type=Path,required=True)
    parser.add_argument("--real",action="store_true")
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="forgemap-parity-") as work:
        base=Path(work)
        if args.real:
            assert os.environ.get("FORGEMAP_PARITY_READONLY")=="1", "use scripts/parity-real.sh"
            comparison=Comparison(args.ts,args.rust,os.environ.copy(),Path.cwd())
        else:
            cfg=create(base/"fixture")
            home=cfg.parent/"home"
            bin_dir=base/"bin"
            bin_dir.mkdir()
            for tool in ["git","gh","glab"]:
                path=bin_dir/tool
                if tool == "git":
                    path.write_text('#!/bin/sh\nif [ "$1" = ls-remote ]; then case "$*" in *git@git.example:*) exit 0;; *) exit 1;; esac; fi\nexec "$PARITY_GIT" "$@"\n')
                else:
                    shutil.copyfile(Path(__file__).with_name("forge_stub.py"),path)
                path.chmod(0o755)
            env={"HOME":str(home),"PATH":str(bin_dir)+os.pathsep+os.environ["PATH"],
                 "UV_THREADPOOL_SIZE":"1","PARITY_GIT":shutil.which("git"),"FORGEMAP_CONFIG":str(cfg),
                 "GIT_OPTIONAL_LOCKS":"0","GIT_CONFIG_NOSYSTEM":"1","CI":"true","NO_COLOR":"1",
                 "GIT_TERMINAL_PROMPT":"0","PYTHONDONTWRITEBYTECODE":"1"}
            if "LLVM_PROFILE_FILE" in os.environ:
                env["LLVM_PROFILE_FILE"] = os.environ["LLVM_PROFILE_FILE"]
            comparison=Comparison(args.ts,args.rust,env,cfg.parent)
        print("# forgemap v0.14.0 parity\n",flush=True)
        try:
            comparison.run(not args.real)
        except Exception:
            if args.real:
                # Exceptions from subprocess and filesystem calls may include paths or argv.
                raise SystemExit("Comparison could not finish; repository details withheld.") from None
            raise


if __name__=="__main__":
    main()
