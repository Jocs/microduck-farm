#!/usr/bin/env bash
# Recheck an already deployed origin with an isolated browser and simulator identities.
set -euo pipefail
source scripts/tools.sh
umask 077
case "${1:-}" in
  preview) export FARM_ORIGIN=https://preview.microduckfarm.dev ;;
  production) export FARM_ORIGIN=https://microduckfarm.dev FARM_FULL_EXPIRY=yes ;;
  *) echo 'Select preview or production.' >&2; exit 2 ;;
esac
stage="$1"
mkdir -p .work docs/evidence
unset FARM_ROSTER FARM_STRESS
node scripts/release-assets.mjs prepare local
export FARM_VERSION="$(node -e "const x=require('./docs/evidence/deployments.json').findLast(d=>d.stage==='$stage');if(!x)process.exit(1);console.log(x.version)")"
node scripts/propagation.mjs
node scripts/public-smoke.mjs
run_browser() {
  local name="$1"
  shift
  FARM_REPORT=".work/$name-$stage.json" node_modules/.bin/playwright test --output=".work/$name-$stage" "$@"
}
run_browser public
node tests/accessibility.mjs --both
node tests/lock.mjs
FARM_ROSTER=yes run_browser roster pair.spec.ts --grep '02 separate'
FARM_STRESS=yes run_browser lifecycle lifecycle.spec.ts --project=chromium
node scripts/evidence.mjs "$stage" ".work/public-$stage.json" ".work/roster-$stage.json" ".work/lifecycle-$stage.json"
node scripts/contact.mjs "$stage"
echo "Public acceptance complete ($stage). Check docs/evidence and inspect each view."
