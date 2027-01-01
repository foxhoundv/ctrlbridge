#!/usr/bin/env python3
"""Single-source version management for CtrlBridge.

Usage:
  scripts/set-version.py 2.4.10     write VERSION and stamp every tracked location
  scripts/set-version.py --check    fail if any location disagrees with VERSION
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VER = r"\d+\.\d+\.\d+[b-z]?"

# (file glob, regex with the version captured between group 1 and group 2)
RULES = [
    ("README.md", rf"^(# CtrlBridge v)({VER})()", re.M),
    ("README.md", rf"^(## What's New in v)({VER})()", re.M),
    ("Dockerfile", rf"^(ARG APP_VERSION=)({VER})()", re.M),
    ("backend/updates.py", rf'(os\.getenv\("APP_VERSION", ")({VER})(")', 0),
    ("frontend/static/js/notifier.js", rf"(currentVersion: ')({VER})(')", 0),
    ("frontend/static/js/auth.js", rf"(data\.version \|\| ')({VER})(')", 0),
    ("frontend/static/index.html", rf'(id="authVersion">Version )({VER})(<)', 0),
    ("backend/main.py", rf"^(CtrlBridge v)({VER})()", re.M),
]
HEADER_GLOB = "frontend/static/js/*.js"
HEADER_RE = re.compile(rf"^(// CtrlBridge v)({VER})()", re.M)


def targets():
    for rel, pattern, flags in RULES:
        yield ROOT / rel, re.compile(pattern, flags)
    for path in sorted(ROOT.glob(HEADER_GLOB)):
        yield path, HEADER_RE


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    check = argv[1] == "--check"
    version = (ROOT / "VERSION").read_text().strip() if check else argv[1].removeprefix("v")
    if not re.fullmatch(VER, version):
        print(f"Invalid version: {version!r}")
        return 2

    problems = []
    for path, regex in targets():
        with open(path, encoding="utf-8", newline="") as fh:
            text = fh.read()
        found = [m.group(2) for m in regex.finditer(text)]
        if check:
            problems += [f"{path.relative_to(ROOT)}: {v} != {version}" for v in found if v != version]
            continue
        new = regex.sub(lambda m: f"{m.group(1)}{version}{m.group(3)}", text)
        if new != text:
            with open(path, "w", encoding="utf-8", newline="") as fh:
                fh.write(new)

    if check:
        if problems:
            print("\n".join(problems))
            return 1
        print(f"All version references match {version}")
        return 0

    (ROOT / "VERSION").write_text(version + "\n")
    print(f"Stamped version {version}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
