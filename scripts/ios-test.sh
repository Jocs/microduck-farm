#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
S=${FARM_SIMULATOR_ID:-}
if [ -z "$S" ] && [ ! -s .work/sim-id ]; then
 runtime=$(xcrun simctl list runtimes -j | node -e "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>console.log(JSON.parse(s).runtimes.filter(x=>x.isAvailable&&x.name.startsWith('iOS')).at(-1).identifier))")
 xcrun simctl create 'MicroDuck Farm QA' "${FARM_PHONE:-com.apple.CoreSimulator.SimDeviceType.iPhone-17}" "$runtime" > .work/sim-id
fi
if [ -z "$S" ]; then S=$(cat .work/sim-id); fi
xcrun simctl bootstatus "$S" -b
if [ "${1:-}" = --layout ]; then
 set -- -only-testing:FarmTests/FarmTests/testChineseLayout \
   -only-testing:FarmTests/FarmTests/testNavigationLayout \
   -only-testing:FarmTests/FarmTests/testSimulationNavigation \
   -only-testing:FarmTests/FarmTests/testChorusStop
fi
# FarmTests locates English accessibility labels. Set the test language
# explicitly so a fresh simulator can inherit any host language.
xcodebuild test -project src-tauri/ios/Farm.xcodeproj -scheme Farm -destination "platform=iOS Simulator,id=$S" -testLanguage en -testRegion US -configuration Debug -parallel-testing-enabled NO -derivedDataPath "$PWD/.work/ios-static" RUST_LIBRARY_DIR="$PWD/src-tauri/target/aarch64-apple-ios-sim/debug" ARCHS=arm64 "$@"
