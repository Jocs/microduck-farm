#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
wrangler="$PWD/node_modules/.bin/wrangler"
base="$(mktemp -d "${TMPDIR:-/tmp}/farm-worker.XXXXXXXX")"
child=''
cleanup_worker(){
 if [ -n "$child" ];then
  kill -TERM "$child" 2>/dev/null || true
  wait "$child" || true
 fi
 cd / && rm -rf "$base"
}
trap cleanup_worker EXIT
trap 'exit 130' INT TERM
mkdir -p "$base"/{src,dist}
cp -R src/core src/worker "$base/src/"
cp wrangler.jsonc "$base/"
if [ "${3:-}" = full ];then
 cp -R dist/. "$base/dist/"
else
 printf '<!doctype html><title>Farm local RTC test</title><video muted autoplay playsinline></video>\n' > "$base/dist/index.html"
fi
cd "$base"
export WRANGLER_REGISTRY_PATH="$base/registry" WRANGLER_CI_DISABLE_CONFIG_WATCHING=true
# Freeze an actual Wrangler bundle. A project edit must not cause an esbuild
# reload, closing WebSockets in the middle of the wall-clock stability run.
"$wrangler" deploy --dry-run --env preview --outdir frozen >/dev/null
"$wrangler" dev frozen/index.js --no-bundle --config wrangler.jsonc --env preview --local --no-infer-origin-from-routes --port "${1:-8791}" --inspector-port "${2:-9431}" --log-level warn &
child=$!
wait "$child"
child=''
