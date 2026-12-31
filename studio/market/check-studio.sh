#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
assets="$SRC/web/public/fari/studio/skills"
if [[ ! -d "$assets" ]]; then assets="$ROOT/.local/entry-assets/services/web/public/fari/studio/skills"; fi
test -f "$assets/guide-playbook.webp"
mkdir -p "$MKT/studio/toonflow" "$MKT/studio/public/fari/studio"
cd "$MKT/studio/toonflow"
ln -sfn "$assets" ../public/fari/studio/skills
ln -sfn "$SRC/web/toonflow/deploy" deploy
ln -sfn "$SRC/web/toonflow/shared-routes.mjs" shared-routes.mjs
cp "$SRC/web/toonflow/studio-skill-marketplace.test.mjs" .
node --experimental-strip-types --test studio-skill-marketplace.test.mjs | tee "$EVIDENCE/studio-market.log"
