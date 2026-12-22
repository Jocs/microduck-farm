#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
source scripts/native-paths.sh
[ "$(uname)" = Darwin ] || { echo 'macOS and Xcode are required.' >&2;exit 1; }
# A local app only. No distribution identity, notarization or upload required.
node_modules/.bin/tauri build --bundles app
source_app='src-tauri/target/release/bundle/macos/MicroDuck Farm.app'
target='artifacts/macos/MicroDuck Farm.app'
mkdir -p artifacts/macos .work
temp=$(mktemp -d ".work/mac-package.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
ditto "$source_app" "$temp/MicroDuck Farm.app"
codesign --force --sign - --timestamp=none "$temp/MicroDuck Farm.app"
codesign --verify --strict --deep "$temp/MicroDuck Farm.app"
if [ -e "$target" ];then mv "$target" ".work/replaced-macos-$(date +%s).app";fi
mv "$temp/MicroDuck Farm.app" "$target"
ditto -c -k --keepParent "$target" artifacts/macos/MicroDuck-Farm-local.zip
shasum -a 256 artifacts/macos/MicroDuck-Farm-local.zip >artifacts/macos/SHA256SUMS
echo 'Ad hoc macOS build in artifacts/macos'
