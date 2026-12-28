#!/bin/bash
# Gets a fresh cloud machine ready to make battle videos. Free tools only; safe to run again.
set -e
cd "$(dirname "$0")"
if ! command -v ffmpeg >/dev/null || ! fc-list | grep -qi "inter"; then
  (apt-get update -qq || true) && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg fonts-inter >/dev/null
fi
uv sync -q --extra voice --extra listen
(cd stage && npm install --no-audit --no-fund --silent)
uv run -q --no-sync aimos setup-voice
uv run -q --no-sync aimos setup-listener
git push --dry-run origin HEAD:claude/lucid-mendel-46cbp9 && echo "READY"
