#!/bin/bash
# Local-only pinned dependencies. Never installs into a system location.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)-$(uname -m)" = Darwin-arm64
export L="$PWD/.local" F="$PWD/studio/fari/services/web/toonflow"
export PATH="$L/bin:$PATH"
R="$L/runtime"
test -d "$R/apps/server/src/utils/workspace/opuscar/library"
test -x "$L/bin/ffmpeg"
test -x "$L/bin/ffprobe"
test -x "$L/bin/bun"
test -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
case "$1" in
  models)
    mkdir -p -m 0700 "$L/models"
    bun --no-env-file "$F/deploy/stage-model-assets.mjs" "$R" "$L/models"
    bun --no-env-file "$F/deploy/stage-model-assets.mjs" "$R" "$L/models" --verify
    # The image build normally supplies this permission through Docker COPY.
    (cd "$L/models/model-assets" && shasum -a 256 -c ../model-assets.sha256 && chmod 0500 deep-filter-0.5.6-aarch64-apple-darwin)
    if [[ ! -d "$L/whisper-src" ]]; then
      git clone --depth=1 --branch=v1.8.2 --filter=blob:none --sparse https://github.com/ggml-org/whisper.cpp.git "$L/whisper-src"
    fi
    cd "$L"
    test "$(git -C whisper-src rev-parse HEAD)" = 4979e04f5dcaccb36057e059bbaed8a2f5288315
    git -C whisper-src sparse-checkout set cmake ggml include src bindings/javascript examples/{cli,bench,server,quantize,vad-speech-segments,deprecation-warning}
    if [[ ! -x cmake-tools/bin/python ]]; then uv venv --python 3.12 cmake-tools; fi
    uv pip install --python cmake-tools/bin/python 'cmake==3.31.6'
    cmake-tools/bin/cmake -S whisper-src -B whisper-build -DWHISPER_BUILD_TESTS=OFF -DGGML_METAL=OFF -DGGML_BLAS=OFF -DBUILD_SHARED_LIBS=OFF -DCMAKE_BUILD_TYPE=Release
    cmake-tools/bin/cmake --build whisper-build -j 4 --target whisper-cli
    cp whisper-build/bin/whisper-cli bin/whisper-cli
    ;;
  test-hand)
    cd "$L/models"
    curl -fsS --max-time 30 'https://storage.googleapis.com/mediapipe-assets/tasks/testdata/vision/pointing_up.jpg?generation=1782185079090086' -o pointing_up.jpg
    echo 'ecf8ca2611d08fa25948a4fc10710af9120e88243a54da6356bacea17ff3e36e  pointing_up.jpg'|shasum -a 256 -c -
    ;;
  render)
    cd "$R/apps/server/src/utils/workspace/opuscar/library"
    npm ci --ignore-scripts --no-audit --no-fund
    if [[ ! -x .venv/bin/python ]]; then uv venv --python 3.12 .venv; fi
    uv pip install --python .venv/bin/python -r requirements.txt
    .venv/bin/python -c 'import numpy,scipy,soundfile,soxr,PIL,fontTools'
    node -e "require('playwright-core');require('three')"
    cat package.json package-lock.json | cksum | cut -d' ' -f1 > node_modules/.lemo-ok
    echo "$(cat requirements.txt|cksum|cut -d' ' -f1)-$(.venv/bin/python -V 2>&1|cut -d. -f1,2)" > .venv/.lemo-core
    cd ../fonts
    python3 install.py fetch .
    ;;
  *) echo "usage: bash studio/prepare-worker.sh models|test-hand|render" >&2; exit 2 ;;
esac
