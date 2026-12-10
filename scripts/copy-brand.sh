#!/bin/sh
# Copies the SAEM logos and fonts from your local Photobooth repo into this repo.
# Usage: scripts/copy-brand.sh ../Photobooth
set -e
SRC="${1:?Usage: scripts/copy-brand.sh <path to Photobooth repo>}"
DST="$(cd "$(dirname "$0")/.." && pwd)/public"
for d in brand fonts; do
  [ -d "$SRC/public/$d" ] || { echo "Not found: $SRC/public/$d"; exit 1; }
  mkdir -p "$DST/$d"
  cp "$SRC/public/$d/"* "$DST/$d/"
done
echo "Copied brand/ and fonts/ from $SRC. Commit them, then push."
