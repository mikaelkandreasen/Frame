#!/bin/sh
# Restores a backup made by backup.sh into the Frame volumes. Stop the stack first (docker compose stop).
# Usage: scripts/restore.sh backups/frame-20261211-120000.tar.gz
# Existing files with the same name in the volumes are overwritten. Not tested against a live Docker host.
set -eu
FILE="${1:?Usage: restore.sh <backup.tar.gz>}"
[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }
DIR=$(cd "$(dirname "$FILE")" && pwd)
BASE=$(basename "$FILE")
docker volume create frame-data >/dev/null
docker volume create frame-rclone-config >/dev/null
docker volume create frame-library >/dev/null
docker run --rm -v frame-data:/v/frame-data -v frame-rclone-config:/v/frame-rclone-config -v frame-library:/v/frame-library \
  -v "$DIR":/in:ro alpine tar xzf "/in/$BASE" -C /v
echo "Restored $BASE. Start the stack again (docker compose up -d)."
