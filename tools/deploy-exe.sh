#!/usr/bin/env sh
# Redeploy the committed game to the exe.dev VM:  sh tools/deploy-exe.sh [vm-name]
# Ships exactly what's in git HEAD (commit first), swaps it in, restarts the service.
set -e
VM="${1:-tunnel-arena}"
git archive --format=tar HEAD | ssh "$VM.exe.xyz" \
  'rm -rf ~/tunnel-arena.new && mkdir ~/tunnel-arena.new && tar xf - -C ~/tunnel-arena.new &&
   rm -rf ~/tunnel-arena.old && { [ -d ~/tunnel-arena ] && mv ~/tunnel-arena ~/tunnel-arena.old || true; } &&
   mv ~/tunnel-arena.new ~/tunnel-arena && sudo systemctl restart tunnel-arena && sleep 1 &&
   systemctl is-active tunnel-arena'
echo "Deployed $(git rev-parse --short HEAD) → https://$VM.exe.xyz/"
