#!/usr/bin/env bash
# Builds a complete, standalone zip including .git for GitHub Desktop.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
[ -f VERSION ] || { echo "ERROR: VERSION missing"; exit 1; }
VERSION=$(tr -d '[:space:]' < VERSION)
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "ERROR: VERSION is not X.Y.Z"; exit 1; }
URL=$(git remote get-url origin 2>/dev/null || true)
[[ "$URL" =~ ^https://github\.com/[^/]+/[^/]+\.git$ ]] || { echo "ERROR: origin missing or not ending in .git ($URL)"; exit 1; }
NAME=$(basename "$URL" .git)
OUT=${1:-"$ROOT/../out"}; mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
ZIP="$OUT/$(echo "$NAME" | tr 'A-Z' 'a-z')-v$VERSION.zip"

if [ -n "$(git status --porcelain)" ]; then echo "ERROR: uncommitted changes"; git status --short; exit 1; fi
[ "$(node -p "require('./package.json').version")" = "$VERSION" ] || { echo "ERROR: package.json differs from VERSION"; exit 1; }
python3 scripts/check-docker.py
git branch -M main
git config branch.main.remote origin
git config branch.main.merge refs/heads/main
git config core.filemode false
git config core.ignorecase true
git config --unset core.autocrlf 2>/dev/null || true
git config --replace-all remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
BAD=$(git ls-files | grep -Ei '(^|/)(\.env|.*\.pem|.*\.key|.*\.p12|.*\.db|.*\.sqlite3?)$' | grep -v '\.env\.example$' || true)
[ -z "$BAD" ] || { echo "ERROR: secrets/data committed:"; echo "$BAD"; exit 1; }
DUP=$(git ls-files | tr 'A-Z' 'a-z' | sort | uniq -d || true)
[ -z "$DUP" ] || { echo "ERROR: names that collide on Windows:"; echo "$DUP"; exit 1; }
git ls-files -z | xargs -0 -r du -k 2>/dev/null | awk '$1>90000{print "ERROR: >90 MB: "$2; bad=1} END{exit bad}'

rm -f .git/index.lock .git/ORIG_HEAD .git/FETCH_HEAD .git/MERGE_HEAD
git gc -q
git fsck --no-progress >/dev/null

rm -f "$ZIP"
python3 -I - "$ROOT" "$NAME" "$ZIP" <<'PY'
import os, subprocess, sys, zipfile
root, name, dst = sys.argv[1:4]
files = [f for f in subprocess.check_output(["git","ls-files","-z"], cwd=root).decode().split("\0") if f]
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(os.path.join(root, f), f"{name}/{f}")
    for d, ds, fs in os.walk(os.path.join(root, ".git")):
        z.writestr(f"{name}/" + os.path.relpath(d, root).replace(os.sep, "/") + "/", "")
        for f in fs:
            p = os.path.join(d, f)
            z.write(p, f"{name}/" + os.path.relpath(p, root).replace(os.sep, "/"))
PY

T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
unzip -q "$ZIP" -d "$T"
( cd "$T/$NAME"
  [ -z "$(git status --porcelain)" ] || { echo "ERROR: zip shows changes"; exit 1; }
  git fsck --no-progress >/dev/null
  [ "$(git remote get-url origin)" = "$URL" ] || { echo "ERROR: wrong origin in zip"; exit 1; }
  [ "$(git rev-parse HEAD)" = "$(git -C "$ROOT" rev-parse HEAD)" ] || { echo "ERROR: HEAD differs"; exit 1; }
  [ -d .git/refs/heads ] && [ -d .git/objects ] || { echo "ERROR: .git lacks refs/objects"; exit 1; } )
echo "OK  $ZIP"
echo "    origin  $URL"
echo "    version $VERSION - commit $(git rev-parse --short HEAD) - $(git ls-files | wc -l) files - $(du -k "$ZIP" | cut -f1) KB"
