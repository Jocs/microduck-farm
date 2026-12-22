#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
source scripts/native-paths.sh
: "${ANDROID_HOME:?Set ANDROID_HOME to an installed Android SDK}"
: "${NDK_HOME:?Set NDK_HOME to the Android NDK directory}"
: "${JAVA_HOME:?Set JAVA_HOME to an installed JDK}"
pnpm run build:native
root=src-tauri/gen/android
if [ ! -f "$root/gradlew" ];then pnpm exec tauri android init --ci --skip-targets-install;fi
python3 scripts/android-config.py "$root/app/src/main"
pnpm exec tauri android build --apk --debug --target aarch64 --ci
mkdir -p artifacts/android
find "$root/app/build/outputs/apk" -name '*.apk' -exec cp {} artifacts/android/ \;
find artifacts/android -name '*.apk' | grep -q .
