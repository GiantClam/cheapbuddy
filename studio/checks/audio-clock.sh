#!/usr/bin/env bash
# Two original clock assertions with local synthetic inputs. No source file or external media modified.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d "$root/.local/stream-clock-XXXXXX")"
trap 'rm -rf "$work"' EXIT
export PATH="$root/.local/bin:$PATH"
vendor="$root/studio/fari/services/web/toonflow"
cd "$work"
mkdir -p deploy/modes/{anatomy-media,showcase}
cp "$vendor/studio-audio-clock-audit.test.mjs" .
ln -s "$vendor/deploy/fariWorkspaceFfmpeg.ts.txt" deploy/
ln -s "$vendor/account-ffmpeg-protocol.mjs" "$vendor/account-ffmpeg-program.mjs" .
ffmpeg -nostdin -v error -f lavfi -i color=red:s=320x180:r=30 -f lavfi -i sine=frequency=440 -t 14 -c:v libx264 -bf 0 -c:a aac deploy/modes/showcase/business-explainer.mp4
ffmpeg -nostdin -v error -f lavfi -i color=blue:s=320x180:r=24 -t 3 -c:v libx264 -an deploy/modes/anatomy-media/push-button.mp4
node --test studio-audio-clock-audit.test.mjs
