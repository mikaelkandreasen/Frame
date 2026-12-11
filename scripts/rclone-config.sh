#!/bin/sh
# Opens rclone's interactive setup with the Frame login volume mounted (add Google Drive, Dropbox, iCloud Drive, Jottacloud ...).
# Afterwards set SYNC_SOURCES in the stack, see the README (step 4).
exec docker run --rm -it -v frame-rclone-config:/config/rclone rclone/rclone config
