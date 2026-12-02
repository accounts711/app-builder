#!/bin/sh
# Backs up everything the app stores (apps, connections, people, audit log) to a dated .tar.gz in ./backups.
# Run it from the app-builder folder:  sh scripts/backup.sh     (put it in cron for a nightly copy)
set -e
cd "$(dirname "$0")/.."
mkdir -p backups
VOL=$(docker volume ls -q | grep -E '(^|_)appdata$' | head -1)
[ -n "$VOL" ] || { echo "No appdata volume found" >&2; exit 1; }
OUT="backups/app-builder-$(date +%Y%m%d-%H%M%S).tar.gz"
docker run --rm -v "$VOL":/data:ro -v "$PWD/backups":/out alpine tar czf "/out/$(basename "$OUT")" -C /data .
chmod 600 "$OUT"
echo "Saved $OUT"
# keep the newest 30
ls -1t backups/app-builder-*.tar.gz | tail -n +31 | xargs -r rm -f
