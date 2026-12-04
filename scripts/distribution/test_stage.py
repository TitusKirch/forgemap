"""Exercise a signed release with generated keys and disposable payloads."""
import functools
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
from threading import Thread
import unittest

ROOT = Path(__file__).resolve().parents[2]


class SignedStage(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.stage = self.root / "stage"
        self.stage.mkdir()
        for name in ("package.json", "Cargo.toml", "forgemap.schema.json", "LICENSE", "install.sh"):
            shutil.copyfile(ROOT / name, self.root / name)
        shutil.copytree(ROOT / "npm", self.root / "npm")
        self.script = self.root / "scripts/distribution/stage.py"
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / "scripts/distribution/stage.py", self.script)
        self.key = self.root / "test.key"
        subprocess.run(["minisign", "-G", "-W", "-p", self.root / "minisign.pub", "-s", self.key],
                       stdout=subprocess.DEVNULL, check=True)
        pubkey = (self.root / "minisign.pub").read_text().splitlines()[1]
        for name in ("Cargo.toml", "install.sh"):
            path = self.root / name
            current = (ROOT / "minisign.pub").read_text().splitlines()[1]
            path.write_text(path.read_text().replace(current, pubkey))
        self.version = json.loads((self.root / "package.json").read_text())["version"]
        self.tag = "v" + self.version
        native = os.environ.get("FORGEMAP_FIXTURE_BINARY")
        stub = f'#!/bin/sh\necho forgemap {self.version}\n'.encode()
        self.binary = Path(native).read_bytes() if native else stub
        host_arch = "aarch64" if os.uname().machine in ("aarch64", "arm64") else "x86_64"
        host_os = "apple-darwin" if sys.platform == "darwin" else "unknown-linux-musl"
        self.host_target = f"{host_arch}-{host_os}"
        self.host_platform = subprocess.check_output(["node", "-p", "process.platform+'-'+process.arch"], text=True).strip()
        for arch in ("aarch64", "x86_64"):
            for os_name in ("unknown-linux-musl", "apple-darwin"):
                target = f"{arch}-{os_name}"
                content = self.binary if target == self.host_target else stub
                with tarfile.open(self.stage / f"forgemap-{target}.tar.gz", "w:gz", compresslevel=1) as archive:
                    info = tarfile.TarInfo("forgemap")
                    info.size, info.mode = len(content), 0o755
                    archive.addfile(info, io.BytesIO(content))
        (self.stage / f"forgemap-{self.version}.crate").write_bytes(b"synthetic crate")
        self.run_stage("prepare")
        self.run_stage("sign", self.key)

    def run_stage(self, action, *extra, ok=True):
        result = subprocess.run([sys.executable, self.script, action, self.tag, self.stage, *extra],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result

    def test_installer_verifies_release_then_replaces_atomically(self):
        # curl reads the staged asset named in its URL. Only the transport is mocked.
        tools = self.root / "tools"
        tools.mkdir()
        curl = tools / "curl"
        curl.write_text('#!/bin/sh\nwhile [ "$#" -gt 3 ]; do shift; done\ntest "$2" = -o || exit 1\ncp "$FIXTURE_STAGE/${1##*/}" "$3"\n')
        curl.chmod(0o755)
        env = dict(os.environ, PATH=str(tools) + ":" + os.environ["PATH"], FIXTURE_STAGE=str(self.stage))
        directory = self.root / "bin with spaces"
        cmd = ["sh", self.root / "install.sh", "--dir", directory, "--version", self.version]
        subprocess.run(cmd, env=env, check=True)
        self.assertEqual((directory / "forgemap").read_bytes(), self.binary)
        previous = b"previous installation"
        (directory / "forgemap").write_bytes(previous)
        for file in ("SHA256SUMS", f"forgemap-{self.host_target}.tar.gz"):
            signature = self.stage / (file + ".sig")
            original = signature.read_bytes()
            digest = hashlib.sha256((self.stage / file).read_bytes()).hexdigest()
            # A genuine signature on the right bytes for a different tag.
            subprocess.run(["minisign", "-S", "-s", self.key, "-m", self.stage / file,
                            "-x", signature, "-t", f"forgemap tag=v0.0.1 file={file} sha256={digest}"],
                           check=True)
            result = subprocess.run(cmd, env=env, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual((directory / "forgemap").read_bytes(), previous)
            signature.write_bytes(original)
        directory.chmod(0o777)
        result = subprocess.run(cmd, env=env, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((directory / "forgemap").read_bytes(), previous)

    @unittest.skipUnless(shutil.which("cargo-binstall"), "cargo-binstall fixture tool unavailable")
    def test_signed_cargo_binstall(self):
        class Handler(SimpleHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass
        server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=self.root))
        thread = Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        (self.root / "releases/download").mkdir(parents=True)
        (self.root / "releases/download" / self.tag).symlink_to(self.stage, target_is_directory=True)
        (self.root / "src").mkdir()
        (self.root / "src/main.rs").write_text("fn main() {}")
        manifest = self.root / "Cargo.toml"
        manifest.write_text(manifest.read_text().replace("https://github.com/TitusKirch/forgemap",
                                                         f"http://127.0.0.1:{server.server_port}"))
        dest = self.root / "install"
        dest.mkdir()
        command = ["cargo-binstall", "--allow-insecure-http", "--no-confirm", "--disable-telemetry", "--no-discover-github-token",
                   "--no-track", "--only-signed", "--disable-strategies", "compile",
                   "--manifest-path", str(manifest), "--install-path", str(dest),
                   "forgemap"]
        env = {key: os.environ[key] for key in ("PATH", "LD_LIBRARY_PATH") if key in os.environ}
        env.update(HOME=str(self.root), CARGO_HOME=str(self.root / ".cargo"))
        subprocess.run(command, env=env, cwd=self.root, timeout=30, check=True)
        self.assertEqual((dest / "forgemap").read_bytes(), self.binary)
        (dest / "forgemap").unlink()
        (self.stage / f"forgemap-{self.host_target}.tar.gz.sig").write_bytes(b"invalid fixture signature")
        result = subprocess.run(command, env=env, cwd=self.root, timeout=30, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((dest / "forgemap").exists())

    def test_local_npm_install_from_signed_tarballs(self):
        project = self.root / "project"
        project.mkdir()
        (project / "package.json").write_text('{"name":"fixture","private":true}')
        paths = [self.stage / f"forgemap-{self.version}.tgz", self.stage / f"forgemap-{self.host_platform}-{self.version}.tgz"]
        subprocess.run(["npm", "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", *paths],
                       cwd=project, check=True, env=dict(os.environ, npm_config_cache=str(self.root / "cache")))
        result = subprocess.check_output([project / "node_modules/.bin/forgemap", "--version"], text=True)
        self.assertEqual(result.strip(), "forgemap " + self.version)

    def test_signed_npm_packages_match_binary_and_reject_tampering(self):
        self.run_stage("verify")
        with tarfile.open(self.stage / f"forgemap-{self.host_platform}-{self.version}.tgz") as platform:
            self.assertEqual(platform.extractfile("package/bin/forgemap").read(), self.binary)
        with tarfile.open(self.stage / f"forgemap-{self.version}.tgz") as wrapper:
            manifest = json.load(wrapper.extractfile("package/package.json"))
            self.assertNotIn("exports", manifest)
            self.assertEqual(manifest["name"], "forgemap")
            self.assertEqual(manifest["optionalDependencies"], {
                f"@kirchdev/forgemap-{os_name}-{arch}": self.version
                for os_name in ("linux", "darwin") for arch in ("x64", "arm64")
            })
        (self.stage / f"forgemap-{self.host_platform}-{self.version}.tgz").write_bytes(b"other")
        self.run_stage("verify", ok=False)


if __name__ == "__main__":
    unittest.main()
