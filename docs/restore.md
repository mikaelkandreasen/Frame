# Backup and restore

- Backup: `scripts/backup.sh [dir]` writes `frame-YYYYMMDD-HHMMSS.tar.gz` with `frame-data` and `frame-rclone-config`.
  The archive holds password hashes and cloud logins: keep it private.
- Restore: stop the stack, then `scripts/restore.sh <file>`, then start the stack.
- The cloud copy (`frame-library`) is not backed up; it is downloaded again by the sync service.
- Not tested against a live Docker host. Try a restore on a spare machine first.
