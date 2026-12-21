#!/usr/bin/env bash
# Usage: scripts/release.sh X.Y.Z   (sets VERSION and package.json, commits, tags)
set -euo pipefail
cd "$(dirname "$0")/.."
V=${1:?usage: scripts/release.sh X.Y.Z}
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "ERROR: not X.Y.Z"; exit 1; }
git diff --quiet && git diff --cached --quiet || { echo "ERROR: commit first"; exit 1; }
git rev-parse -q --verify "refs/tags/v$V" >/dev/null && { echo "ERROR: tag v$V exists"; exit 1; }
grep -q "^## \[$V\]" CHANGELOG.md || { echo "ERROR: CHANGELOG.md has no entry for $V"; exit 1; }
echo "$V" > VERSION
sed -i -E "s/\"version\": \"[0-9.]+\"/\"version\": \"$V\"/" package.json
git add VERSION package.json
git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q -m "release: v$V" || true
git -c user.name="Claude" -c user.email="noreply@anthropic.com" tag -a "v$V" -m "Version $V"
