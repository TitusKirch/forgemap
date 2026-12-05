#!/usr/bin/env python3
"""The fixture's remote inventory. All other Git operations use the real local Git."""
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import unquote

tool = Path(sys.argv[0]).name
args = sys.argv[1:]
if tool == "git":
    if args[:1] == ["ls-remote"]:
        sys.exit(0 if args[-1].startswith("git@git.example:") else 1)
    os.execv(os.environ["PARITY_GIT"], ["git", *args])
if tool == "glab" and os.environ.get("GITLAB_HOST") != "gitlab.example":
    # The release's validate call passes the hostname as a flag.
    if args != ["auth", "status", "--hostname", "gitlab.example"]:
        sys.exit(1)
if args[:1] == ["auth"]:
    sys.exit(0)
if args[:2] == ["api", "graphql"]:
    data = {}
    for key, owner, name in re.findall(r'(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)', args[-1]):
        data[key] = None if name in {"gone","unreachable"} else {"nameWithOwner": f"{owner}/{name}"}
    for key, slug in re.findall(r'(r\d+): project\(fullPath: "([^"]+)"\)', args[-1]):
        data[key] = {"fullPath": slug}
    print(json.dumps({"data": data}))
elif args[:1] == ["api"] and args[1].startswith("repos/"):
    if args[1].endswith(("/gone", "/unreachable")):
        print("404 Not Found" if args[1].endswith("/gone") else "offline", file=sys.stderr)
        sys.exit(1)
    print(args[1][len("repos/"):])
elif args[:1] == ["api"] and args[1].startswith("projects/"):
    print(json.dumps({"path_with_namespace": unquote(args[1][len("projects/"):])}))
else:
    sys.exit(1)
