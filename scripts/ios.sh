#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
source scripts/native-paths.sh
if [ "${FARM_SKIP_WEB:-}" != 1 ]; then pnpm build:native; fi
# Match the Rust and C dependencies to the Xcode project's minimum OS.
export IPHONEOS_DEPLOYMENT_TARGET=15.0
profile=debug
target=aarch64-apple-ios-sim
sdk=iphonesimulator
config=Debug
destination="iOS Simulator"
cargoOptions=(--locked)
if [ "${1:-sim}" = device ]; then
 target=aarch64-apple-ios
 sdk=iphoneos
 config=Release
 destination=iOS
 profile=release
 cargoOptions+=(--release)
fi
cargo build --lib --manifest-path src-tauri/Cargo.toml --target "$target" --features custom-protocol "${cargoOptions[@]}"
icon=src-tauri/ios/Assets.xcassets/AppIcon.appiconset
mkdir -p "$icon"
cp src-tauri/icons/ios/AppIcon-512@2x.png "$icon/AppIcon.png"
printf '%s\n' '{"images":[{"filename":"AppIcon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}' > "$icon/Contents.json"
(cd src-tauri/ios && xcodegen generate)
xcodebuild -project src-tauri/ios/Farm.xcodeproj -scheme Farm -sdk "$sdk" -configuration "$config" -destination "generic/platform=$destination" -derivedDataPath "$PWD/.work/ios-static" RUST_LIBRARY_DIR="$PWD/src-tauri/target/$target/$profile" CODE_SIGNING_ALLOWED=NO ARCHS=arm64 build
mkdir -p "artifacts/$sdk"
app=".work/ios-static/Build/Products/$config-$sdk/Farm.app"
otool -L "$app/Farm" >"artifacts/$sdk/dependencies.txt"
if grep -E '/Users/|libfarm_native.dylib|/private/|/target/' "artifacts/$sdk/dependencies.txt"; then
 echo "Unexpected runtime dependency" >&2
 exit 1
fi
if [ "$(stat -f '%z' "$app/Farm")" -lt 4000000 ];then
 echo 'Native code or UI assets missing from the bundle' >&2
 exit 1
fi
ditto "$app" "artifacts/$sdk/new.app"
# Keep the Xcode build products available to XCTest. Strip object file paths
# only from the exported, unsigned local copy.
xcrun strip -S "artifacts/$sdk/new.app/Farm"
if [ -e "artifacts/$sdk/Farm.app" ]; then mv "artifacts/$sdk/Farm.app" ".work/replaced-$sdk-$(date +%s).app"; fi
mv "artifacts/$sdk/new.app" "artifacts/$sdk/Farm.app"
bash scripts/ios-package.sh "$sdk"
