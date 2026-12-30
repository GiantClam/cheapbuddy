#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="/opt/homebrew/bin:$PATH"
work="$PWD/test-results/creation"
fixtures="$work/fixtures"
tools="$work/tools/node_modules"
mkdir -p "$fixtures"

# Tool overrides are useful on machines which already have an FFmpeg installation.
ffmpeg="${CHEAPBUDDY_FFMPEG_PATH:-$(command -v ffmpeg || echo "$tools/@ffmpeg-installer/darwin-arm64/ffmpeg")}"
export CHEAPBUDDY_FFPROBE_PATH="${CHEAPBUDDY_FFPROBE_PATH:-$(command -v ffprobe || echo "$tools/@ffprobe-installer/darwin-arm64/ffprobe")}"
if [[ ! -x "$CHEAPBUDDY_FFPROBE_PATH" || ! -x "$ffmpeg" ]]; then
  echo '请先配置 CHEAPBUDDY_FFPROBE_PATH 和 CHEAPBUDDY_FFMPEG_PATH。详见 create/testing/README.md。' >&2
  exit 1
fi

# Offline fixtures only. They never depend on a provider, camera or microphone.
render() {
  "$ffmpeg" -nostdin -loglevel error -y -f lavfi -i "$@"
}
if [[ ! -s "$fixtures/image.png" || ! -s "$fixtures/video.mp4" || ! -s "$fixtures/audio.wav" ]]; then
  render 'mandelbrot=s=1024x1024:start_scale=0.25:maxiter=90' -frames:v 1 "$fixtures/image.png"
  render 'mandelbrot=s=640x360:r=24:start_scale=1.5:end_scale=0.2:end_pts=72:maxiter=90' \
    -t 3 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$fixtures/video.mp4"
  render 'anullsrc=r=44100:cl=mono' -t 3 -c:a pcm_s16le "$fixtures/audio.wav"
fi
for file in image.png video.mp4 audio.wav; do
  "$CHEAPBUDDY_FFPROBE_PATH" -v error -show_entries stream=codec_name,width,height,duration -of csv "$fixtures/$file"
done
[[ "${1:-}" != "--prepare" ]] || exit 0
if [[ "${1:-}" == "--check" ]]; then exec node create/testing/check.mjs; fi

export SUB2API_URL=http://127.0.0.1:5381 CHEAPBUDDY_RELAY_URL=http://127.0.0.1:5381
export CHEAPBUDDY_STUDIO_DIR="$work/private"
if [[ "${1:-}" == "--browser" ]]; then
  export SUB2API_URL=http://127.0.0.1:5391 CHEAPBUDDY_RELAY_URL=http://127.0.0.1:5391
  mkdir -p "$work/private"
  export CHEAPBUDDY_STUDIO_DIR="$(mktemp -d "$work/private/browser.XXXXXXXX")"
fi
export VITE_API_BASE_URL=/api/v1 VITE_MEDIA_USAGE_API_BASE_URL="$CHEAPBUDDY_RELAY_URL"
export VITE_WORKBUDDY_BASE_URL="$CHEAPBUDDY_RELAY_URL/v1"
export VITE_TURNSTILE_REQUIRED=false VITE_TURNSTILE_SITE_KEY='' VITE_CHEAPBUDDY_SSO_LOCAL=0
exec node create/testing/preview.mjs
