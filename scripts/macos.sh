#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
source scripts/native-paths.sh
[ "$(uname)" = Darwin ] || { echo 'macOS and Xcode are required.' >&2;exit 1; }
source_app='src-tauri/target/release/bundle/macos/MicroDuck Farm.app'
target='artifacts/macos/MicroDuck Farm.app'
signing_error() {
  echo "$1 Set FARM_MAC_SIGN_IDENTITY to select a local signing identity, or - for ad hoc." >&2
  exit 1
}

# A stable designated requirement lets macOS recognise later local builds.
# Never pick between multiple developers, print certificate details, or silently
# replace a development-signed app with an ad hoc build.
identity=${FARM_MAC_SIGN_IDENTITY:-}
release_tag=''
if [ "${1:-}" = --release ]; then
  release_tag=${2:?Usage: pnpm run build:mac --release vX.Y.Z}
  python3 scripts/macos-release.py "$release_tag" --check
  identity=-
fi
previous_requirement=''
if [ -z "$identity" ]; then
  if [ -e "$target" ]; then
    previous=$(codesign -dvv -r- "$target" 2>&1) || signing_error 'Cannot inspect the installed local build.'
    if ! grep -qx 'Signature=adhoc' <<<"$previous"; then
      previous_requirement=$(sed -n 's/^#* *designated => //p' <<<"$previous")
      [ -n "$previous_requirement" ] || signing_error 'Cannot determine the previous signing requirement.'
    fi
  fi
  if [ "${CI:-false}" = false ]; then
    identity=$(security find-identity -v -p codesigning 2>/dev/null |
      awk '/"Apple Development: / && length($2) == 40 && $2 ~ /^[[:xdigit:]]+$/ {print $2}') ||
      signing_error 'Cannot list valid signing identities.'
    if [[ "$identity" == *$'\n'* ]]; then
      signing_error 'Multiple Apple Development identities are available.'
    fi
    if [ -z "$identity" ]; then
      all=$(security find-identity -p codesigning 2>/dev/null) || signing_error 'Cannot check signing identities.'
      if [[ "$all" == *'"Apple Development: '* ]]; then
        signing_error 'Apple Development identity is unavailable or expired.'
      fi
    fi
  fi
  if [ -z "$identity" ]; then
    [ -z "$previous_requirement" ] || signing_error 'Previous build requires a signing identity.'
    identity=-
  fi
fi
if [ "$identity" = - ]; then
  echo 'Using ad hoc signing. macOS may request Keychain access again after rebuilding.' >&2
else
  echo 'Using a local code signing identity.'
fi

# Sign the staged bundle once with our chosen local identity. Do not import
# distribution credentials or request notarization during local packaging.
unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
node_modules/.bin/tauri build --bundles app
mkdir -p artifacts/macos .work
temp=$(mktemp -d ".work/mac-package.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
ditto "$source_app" "$temp/MicroDuck Farm.app"
if [ -n "$release_tag" ]; then
  # Bundle both sets of notices before signing, without updating docs/evidence.
  python3 scripts/native-notices.py --macos "$temp/MicroDuck Farm.app/Contents/Resources/THIRD-PARTY-NOTICES.txt"
fi
codesign --force --sign "$identity" --timestamp=none "$temp/MicroDuck Farm.app" 2>/dev/null ||
  signing_error 'Signing failed. Check certificate validity and private key access.'
codesign --verify --strict --deep "$temp/MicroDuck Farm.app" 2>/dev/null ||
  signing_error 'The new app did not pass signature verification.'
if [ -n "$release_tag" ]; then
  # A release must never replace a developer's local app or its ZIP.
  python3 scripts/macos-release.py "$release_tag" --app "$temp/MicroDuck Farm.app"
  exit 0
fi
if [ -n "$previous_requirement" ]; then
  codesign --verify -R "=$previous_requirement" "$temp/MicroDuck Farm.app" 2>/dev/null ||
    signing_error 'New signing identity does not match the previous local build.'
fi
if [ -e "$target" ];then mv "$target" ".work/replaced-macos-$(date +%s).app";fi
mv "$temp/MicroDuck Farm.app" "$target"
ditto -c -k --keepParent "$target" artifacts/macos/MicroDuck-Farm-local.zip
shasum -a 256 artifacts/macos/MicroDuck-Farm-local.zip >artifacts/macos/SHA256SUMS
echo 'Local macOS build in artifacts/macos'
