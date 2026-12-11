#!/bin/sh
# Backs up the Frame volumes to ./backups/frame-YYYYMMDD-HHMMSS.tar.gz
# Contains: frame-data (users, settings, uploaded photos) and frame-rclone-config (cloud logins: Jottacloud, Google Drive, Dropbox, iCloud).
# The Jottacloud copy (frame-library) is not included by default, it is re-downloaded from Jottacloud.
# Add INCLUDE_LIBRARY=1 to include it too.
# NOTE: the archive holds the rclone login and password hashes. Keep it private.
# Written for v0.3.0 and not tested against a live Docker host by the author, try a restore on a spare machine first.
set -eu
DEST="${1:-./backups}"
mkdir -p "$DEST"
STAMP=$(date +%Y%m%d-%H%M%S)
VOLS="-v frame-data:/v/frame-data:ro -v frame-rclone-config:/v/frame-rclone-config:ro"
DIRS="frame-data frame-rclone-config"
if [ "${INCLUDE_LIBRARY:-0}" = "1" ]; then
  VOLS="$VOLS -v frame-library:/v/frame-library:ro"
  DIRS="$DIRS frame-library"
fi
# shellcheck disable=SC2086
docker run --rm $VOLS -v "$(cd "$DEST" && pwd)":/out alpine \
  tar czf "/out/frame-$STAMP.tar.gz" -C /v $DIRS
chmod 600 "$DEST/frame-$STAMP.tar.gz"
echo "Backup written to $DEST/frame-$STAMP.tar.gz"
