#!/usr/bin/env bash
# Run Fari's unedited tests in a temporary clone with the preexisting local MP4 library.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
export PATH="$root/.local/bin:/opt/homebrew/bin:$PATH"
export GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=file GIT_TERMINAL_PROMPT=0
python3 studio/checks/local-originals.py
output="$root/test-results/studio/original-media"
src="$root/.local/original-media/b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692"
work="$(mktemp -d "$root/.local/original-test-XXXXXX")"
# A very long macOS TMPDIR prevents AF_UNIX from binding paths over 103 bytes.
scratch="$(mktemp -d /private/tmp/cb-XXXXXX)"
trap 'rm -rf "$work" "$scratch"' EXIT
site="$(python3 -c 'import site;print(site.getusersitepackages())')"
mkdir -p "$work"/{studio,toonflow-cache,tmp,home}
mkdir -p "$work/studio/fari/services" "$work/home/Library"
# The deterministic Python worker deliberately drops PYTHONPATH.
ln -s "$HOME/Library/Python" "$work/home/Library/Python"
cp -cR studio/fari/services/web "$work/studio/fari/services/"
for folder in admin gateway;do ln -s "$root/studio/fari/services/$folder" "$work/studio/fari/services/$folder"; done
ln -s "$root/studio/fari/packages" "$work/studio/fari/packages"
ln -s "$root/public" "$work/public"
cd "$work/studio/fari/services/web/toonflow"
pin="$(cat upstream.rev)"
test "$pin" = '2112d7cd65374d11ce67f64790705618c261f597'
ln -s "$root/studio/toonflow" "$work/toonflow-cache/$pin"
for folder in showcase anatomy-media skill-media;do
  for film in "$src/$folder/"*.mp4;do ln "$film" "deploy/modes/$folder/"; done
done
# Restrict network requests to loopback. No user credentials are passed to the test runner.
run_tests() {
  env -i HOME="$work/home" PATH="$PATH" TMPDIR="$scratch" PYTHONPATH="$site" LANG=en_US.UTF-8 \
    TOONFLOW_SOURCE_CACHE="$work/toonflow-cache" GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=file \
    /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*") (remote unix-socket))' \
    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --test --test-concurrency=4 "$@"
}
# Only this separate test copy changes the two hard-coded tool locations, leaving all assertions intact.
sed "s|/opt/homebrew/bin/ff|$root/.local/bin/ff|g" studio-science3d.test.mjs >science-local.mjs
run_tests --test-name-pattern='P3 Engine B routing' science-local.mjs >"$output/science-local.log" 2>&1
run_tests studio-audio-clock-audit.test.mjs studio-ecom-skill.test.mjs studio-motion.test.mjs studio-science3d.test.mjs >"$output/focused.log" 2>&1
tail -8 "$output/focused.log"
run_tests ./studio*.test.mjs >"$output/suite.log" 2>&1
tail -8 "$output/suite.log"

set +e
other=()
for file in *.test.mjs;do [[ "$file" = studio* ]] || other+=("$file");done
set -e
run_tests "${other[@]}" >"$output/other.log" 2>&1
tail -8 "$output/other.log"
cd "$root"
python3 - <<'PY'
import json,re
from collections import Counter
from pathlib import Path
dest = Path('test-results/studio/original-media')
def results(path):
    text = path.read_text().split('✖ failing tests:')[0]
    labels = {'✔':'passed','✖':'failed','﹣':'skipped'}
    return {re.sub(r' \([0-9.]+ms\).*','',line[2:]):labels[line[0]]
            for line in text.splitlines() if line[:1] in labels}
before=results(dest.parent/'original.log')
after=results(dest/'suite.log')
fallback=results(dest/'science-local.log')
assert len(before)==len(after)==1384 and before.keys()==after.keys()
assert len(fallback)==1
changed=[dict(test=k,before=old,after=after[k],localTools=fallback.get(k))
         for k,old in before.items() if old!='passed' or after[k]!='passed']
assert all(item['after']=='passed' or item['after']=='skipped' and item['localTools']=='passed' for item in changed)
report=dict(baseline=Counter(before.values()),rerun=Counter(after.values()),cases=changed)
(dest/'comparison.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print('Confirmed all 1,384 baseline titles.')
PY
