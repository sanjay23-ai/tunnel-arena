#!/usr/bin/env sh
# Redeploy the committed game to the exe.dev VM:  sh tools/deploy-exe.sh [vm-name]
# Ships exactly what's in git HEAD (commit first), swaps it in, restarts the service.
# Also publishes the Android app (…/tunnel-arena.apk): the APK GitHub Actions built
# for this commit. Not built yet? The previous APK stays.
set -e
VM="${1:-tunnel-arena}"
HOST="$VM.exe.xyz"
git archive --format=tar HEAD | ssh "$HOST" \
  'rm -rf ~/tunnel-arena.new && mkdir ~/tunnel-arena.new && tar xf - -C ~/tunnel-arena.new'

APK_NOTE="no APK built for this commit yet, kept the previous one"
RUN=$(gh run list --workflow android.yml --commit "$(git rev-parse HEAD)" --status success --limit 1 --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
if [ -n "$RUN" ]; then
  TMP=$(mktemp -d)
  if gh run download "$RUN" --name tunnel-arena-apk --dir "$TMP" && [ -s "$TMP/tunnel-arena.apk" ]; then
    ssh "$HOST" 'cat > ~/tunnel-arena.new/tunnel-arena.apk' < "$TMP/tunnel-arena.apk"
    APK_NOTE="APK from build $RUN"
  fi
  rm -rf "$TMP"
fi

ssh "$HOST" \
  '{ [ -f ~/tunnel-arena.new/tunnel-arena.apk ] || cp ~/tunnel-arena/tunnel-arena.apk ~/tunnel-arena.new/ 2>/dev/null || true; } &&
   rm -rf ~/tunnel-arena.old && { [ -d ~/tunnel-arena ] && mv ~/tunnel-arena ~/tunnel-arena.old || true; } &&
   mv ~/tunnel-arena.new ~/tunnel-arena && sudo systemctl restart tunnel-arena && sleep 1 &&
   systemctl is-active tunnel-arena'
echo "Deployed $(git rev-parse --short HEAD) → https://$HOST/  ($APK_NOTE)"
