#!/bin/sh
# Keeps local copies of cloud photo folders in /photos (read-only for Frame). Runs inside the "jotta-sync" service.
#
#   SYNC_SOURCES  "Name=remote:path,Name2=remote2:path"  (remote = a remote name from rclone.conf)
#                 Each source is mirrored into /photos/<Name>/, so every source is a folder you can pick per frame.
#                 Example: Jottacloud=jotta:Billeder/Ramme,Drive=gdrive:Familiebilleder,Dropbox=dropbox:Camera Uploads
#   JOTTA_PATH    old setting: mirrors jotta:<path> straight into /photos (used only when SYNC_SOURCES is empty)
#   SYNC_MINUTES  minutes between syncs (default 15)
#   SYNC_ONCE=1   one round, then exit (tests)
# The sync is one way: nothing is ever changed in the cloud. A source that suddenly lists no photos at all is NOT
# synced (a wrong path or a lost login would otherwise empty the local copy); it is reported as "empty_remote".
set -u
CONF="${RCLONE_CONFIG:-/config/rclone/rclone.conf}"
PHOTOS="${PHOTOS_DIR:-/photos}"
STATUS="$PHOTOS/.sync-status.json"
INC='*.{jpg,jpeg,png,webp,gif,avif,heic,heif}'
MINUTES="${SYNC_MINUTES:-15}"

list_sources() {
  if [ -n "${SYNC_SOURCES:-}" ]; then
    printf '%s\n' "$SYNC_SOURCES" | tr ',' '\n'
  elif [ -n "${JOTTA_PATH:-}" ]; then
    printf '=jotta:%s\n' "$JOTTA_PATH"
  fi
}

count_files() { find "$1" -type f ! -name ".*" 2>/dev/null | wc -l | tr -d ' '; }

round() {
  NOW=$(date +%s)
  PREV=$(sed -n 's/.*"lastOk":\([0-9]*\).*/\1/p' "$STATUS" 2>/dev/null | head -n1)
  ALL_OK=1
  TOTAL=0
  JSON=""
  SOURCES=$(list_sources)
  if [ -z "$SOURCES" ]; then echo "idle: set SYNC_SOURCES (or JOTTA_PATH), see README"; return; fi
  if [ ! -f "$CONF" ]; then echo "idle: no rclone config at $CONF, see README"; return; fi
  OLDIFS=$IFS
  IFS='
'
  for ENTRY in $SOURCES; do
    IFS=$OLDIFS
    NAME=${ENTRY%%=*}
    REMOTE=${ENTRY#*=}
    NAME=$(printf '%s' "$NAME" | sed 's/^ *//; s/ *$//')
    REMOTE=$(printf '%s' "$REMOTE" | sed 's/^ *//; s/ *$//')
    ERR=""
    case "$NAME" in *[!A-Za-z0-9\ _.-]*|.*) ERR="bad_name" ;; esac
    case "$REMOTE" in *:*) ;; *) ERR="bad_remote" ;; esac
    if [ -n "$NAME" ]; then DEST="$PHOTOS/$NAME"; else DEST="$PHOTOS"; fi
    N=0
    if [ -z "$ERR" ]; then
      mkdir -p "$DEST"
      FIRST=$(rclone lsf "$REMOTE" --config "$CONF" -R --files-only --ignore-case --include "$INC" 2>/dev/null | head -n 1)
      LOCAL=$(count_files "$DEST")
      if [ -z "$FIRST" ] && [ "$LOCAL" -gt 0 ]; then
        ERR="empty_remote"
      elif rclone sync "$REMOTE" "$DEST" --config "$CONF" --ignore-case --include "$INC" --exclude ".sync-status.json" --transfers 4 --log-level NOTICE; then
        :
      else
        ERR="failed"
      fi
      N=$(count_files "$DEST")
    fi
    if [ -n "$ERR" ]; then ALL_OK=0; echo "[$NAME] $ERR"; OKV=false; ERRJ="\"$ERR\""; else OKV=true; ERRJ=null; fi
    TOTAL=$((TOTAL + N))
    JSON="$JSON${JSON:+,}{\"name\":\"$NAME\",\"ok\":$OKV,\"at\":$NOW,\"files\":$N,\"error\":$ERRJ}"
    IFS='
'
  done
  IFS=$OLDIFS
  if [ "$ALL_OK" = 1 ]; then LAST=$NOW; else LAST=${PREV:-0}; fi
  if [ "$ALL_OK" = 1 ]; then OKTOP=true; else OKTOP=false; fi
  printf '{"ok":%s,"at":%s,"lastOk":%s,"files":%s,"sources":[%s]}\n' "$OKTOP" "$NOW" "$LAST" "$TOTAL" "$JSON" > "$STATUS.tmp" && mv "$STATUS.tmp" "$STATUS"
}

while true; do
  round
  [ "${SYNC_ONCE:-0}" = 1 ] && exit 0
  sleep $((MINUTES * 60))
done
