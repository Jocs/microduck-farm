#!/usr/bin/env bash
# Pack the same exported app used for local testing. No distribution signing.
set -euo pipefail
umask 077
case "${1:-}" in
  iphoneos) platform=iPhoneOS; binary=IOS; label=unsigned ;;
  iphonesimulator) platform=iPhoneSimulator; binary=IOSSIMULATOR; label=simulator ;;
  *) echo 'Expected iphoneos or iphonesimulator.' >&2; exit 2 ;;
esac
mkdir -p .work
temp="$(mktemp -d ".work/ios-package.XXXXXXXX")"
trap 'rm -rf "$temp"' EXIT
app="artifacts/$1/Farm.app"
zipfile="Farm-$label.zip"
test -x "$app/Farm"
test "$(plutil -extract CFBundleSupportedPlatforms.0 raw -o - "$app/Info.plist")" = "$platform"
xcrun vtool -show-build "$app/Farm" | grep -Eq "platform +$binary$"
ditto -c -k --norsrc --keepParent "$app" "$temp/$zipfile"
ditto -x -k "$temp/$zipfile" "$temp/restored"
test -x "$temp/restored/Farm.app/Farm"
diff -qr "$app" "$temp/restored/Farm.app"
mv "$temp/$zipfile" "artifacts/$zipfile"
(cd artifacts && shasum -a 256 "$zipfile" > "$zipfile.sha256" && shasum -a 256 -c "$zipfile.sha256")
