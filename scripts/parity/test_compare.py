"""Negative controls for failures that a parity run must distinguish."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from compare import PathCheck, Result, depth_diagnostics, linked_checkout, path_outcome


class PathParity(unittest.TestCase):
    def test_only_a_registered_worktree_qualifies(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            env = {"HOME": work, "PATH": os.defpath, "GIT_CONFIG_NOSYSTEM": "1"}
            def git(*args):
                subprocess.run(["git", *args], env=env, check=True, capture_output=True)
            main, linked, copy = (root / name for name in ("main", "linked", "copy"))
            git("init", "-q", main)
            git("-C", main, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                "commit", "-qm", "seed", "--allow-empty")
            git("-C", main, "worktree", "add", "-q", "--detach", linked)
            copy.mkdir()
            (copy / ".git").write_bytes((linked / ".git").read_bytes())
            self.assertTrue(linked_checkout(linked, env))
            self.assertFalse(linked_checkout(main, env))
            self.assertFalse(linked_checkout(copy, env))

    def test_only_the_expected_rejection_passes(self):
        path = Path("/fixture/forge/team/branches/topic")
        reasons = depth_diagnostics("hub", "team/branches")
        ordinary = PathCheck(["path", "hub:team/branches/topic"], path, reasons)
        cloned = PathCheck(["path", "--cloned", "team/branches/topic"], path)
        rejected = [Result(1, b"", reason + b"\n", 0) for reason in reasons]
        self.assertEqual(path_outcome(ordinary, rejected), "depth rejection")
        self.assertEqual(path_outcome(cloned, rejected), "failed")
        for code, out, err in [(0, b"", reasons[1]), (1, b"noise", reasons[1]), (1, b"", b"bad config")]:
            with self.subTest(code=code, out=out, err=err):
                self.assertEqual(path_outcome(ordinary, [rejected[0], Result(code, out, err, 0)]), "failed")
        wrong = Result(1, b"", b"unknown forge", 0)
        self.assertEqual(path_outcome(ordinary, [wrong, wrong]), "failed")
        for output in [b"", b"/fixture/wrong\n", bytes(path) + b"\n"]:
            result = Result(0, output, b"", 0)
            expected = "resolved" if output == bytes(path) + b"\n" else "failed"
            self.assertEqual(path_outcome(cloned, [result, result]), expected)
