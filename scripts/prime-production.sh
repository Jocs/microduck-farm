#!/usr/bin/env bash
# Optional additive release for a UI-only change. Run from the repository root
# after checking preview. Without --publish this performs a local dry run only.
set -euo pipefail
source scripts/tools.sh
umask 077
case "$#" in
  0) publish=0 ;;
  1) [ "$1" = --publish ] || exit 2; publish=1 ;;
  *) exit 2 ;;
esac
root="$PWD"
base=$(node scripts/prime-assets.mjs)
cd "$base"
live=$(node -p 'require("./.work/primed.json").old')
wrangler="$root/node_modules/.bin/wrangler"
"$wrangler" deploy --env "" --dry-run --outdir .work/dry-production
cmp .work/dry-production/index.js "artifacts/releases/$live/worker.js"
echo "Dry run matches the current Worker. Existing HTML and assets preserved."
if [ "$publish" != 1 ]; then exit 0; fi
# Refuse to act if a different release has appeared since the archive check.
"$wrangler" deployments list --env "" --json > .work/before.json
node - <<'JS'
const data = require('./.work/before.json')
const row = (Array.isArray(data) ? data : data.deployments).toSorted(
  (a,b) => Date.parse(b.created_on) - Date.parse(a.created_on)
)[0]
const live = require('./docs/evidence/deployments.json').findLast(r => r.stage === 'production')
if (live.deployment !== row.id || !row.versions.some(
  v => v.percentage === 100 && v.version_id === live.version
)) throw Error('Production changed. Recheck deployment history before publishing.')
JS
"$wrangler" deploy --env "" --keep-vars --message "MicroDuck Farm: add previewed immutable bundles before the HTML change" | tee .work/upload-production.log
node "$root/scripts/deployment.mjs" production
node "$root/scripts/release-assets.mjs" archive production
cp .work/primed.json "$root/docs/evidence/primed-bundles.json"
# Keep recovery information independent from the candidate release files.
printf '%s\n' "$base" > "$root/.work/primed-production-path"
export FARM_ORIGIN="$(cat .work/production.origin)"
export FARM_VERSION="$(cat .work/production.version)"
node "$root/scripts/propagation.mjs"
node "$root/scripts/public-smoke.mjs"
cp docs/evidence/http-production.json "$root/docs/evidence/http-primed.json"
