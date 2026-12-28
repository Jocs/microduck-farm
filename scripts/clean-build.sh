#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
root="$PWD"
temp=$(mktemp -d /tmp/farm-build.XXXXXXXX)
trap 'rm -rf "$temp"' EXIT
mkdir -p docs/evidence
cp components.json package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json vite.config.ts biome.json playwright.config.ts index.html wrangler.jsonc "$temp/"
cp -R src tests scripts public art "$temp/"
cd "$temp"
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
node_modules/.bin/wrangler deploy --dry-run --env preview --outdir .work/dry-preview
node_modules/.bin/wrangler deploy --dry-run --env "" --outdir .work/dry-production
if [ -d "$root/dist" ];then
 diff -qr "$root/dist" dist
 echo 'Independent web build matches every byte of dist.'
fi
