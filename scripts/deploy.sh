#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
umask 077
case "$1" in
 preview) envname=preview ;;
 production) envname='' ;;
 *) echo "Choose preview or production." >&2;exit 2 ;;
esac
stage=$1
mkdir -p .work docs/evidence
pnpm typecheck
pnpm lint
pnpm test
pnpm build
node scripts/release-assets.mjs prepare "$stage"
node_modules/.bin/wrangler deploy --dry-run --env "$envname" --outdir ".work/dry-$stage"
node_modules/.bin/wrangler deploy --env "$envname" --keep-vars --message "MicroDuck Farm simulated preview 0.1.0" | tee ".work/upload-$stage.log"
node scripts/deployment.mjs "$stage"
node scripts/release-assets.mjs archive "$stage"
export FARM_ORIGIN="$(cat ".work/$stage.origin")"
export FARM_VERSION="$(cat ".work/$stage.version")"
node scripts/propagation.mjs
node scripts/public-smoke.mjs
