#!/usr/bin/env python3
"""Print the next release version: YYYY.MM.DD, then YYYY.MM.DDb, c, ... for same-day releases.

Usage: scripts/next-version.py [--date YYYY-MM-DD]   (defaults to today's local date)
Existing releases are read from git tags (run `git fetch --tags` first).
"""
import datetime
import subprocess
import sys

args = sys.argv[1:]
if args[:1] == ["--date"] and len(args) == 2:
    day = datetime.date.fromisoformat(args[1])
elif not args:
    day = datetime.date.today()
else:
    sys.exit(__doc__)

base = day.strftime("%Y.%m.%d")
tags = subprocess.run(["git", "tag", "--list", f"v{base}*"], capture_output=True, text=True, check=True).stdout.split()
taken = {t.removeprefix("v")[len(base):] for t in tags}

if "" not in taken:
    print(base)
else:
    for letter in "bcdefghijklmnopqrstuvwxyz":
        if letter not in taken:
            print(base + letter)
            break
    else:
        sys.exit("No release letters left for today.")
