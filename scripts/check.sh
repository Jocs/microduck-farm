#!/usr/bin/env bash
# Run the local acceptance pipeline from the project root.
set -euo pipefail
source scripts/tools.sh
umask 077
mkdir -p .work docs/evidence
if [ ! -x node_modules/.bin/vite ];then pnpm install --frozen-lockfile;fi
quick=${FARM_QUICK:-0}
port=${FARM_TEST_PORT:-8851}
inspector=${FARM_INSPECTOR_PORT:-9451}
pid=''
stop_worker(){
 if [ -n "$pid" ];then
  kill -TERM "$pid" 2>/dev/null || true
  wait "$pid" || true
  pid=''
 fi
}
trap stop_worker EXIT
trap 'exit 130' INT TERM

start_worker(){
 stop_worker
 port=$((port+1))
 inspector=$((inspector+1))
 export FARM_ORIGIN="http://127.0.0.1:$port"
 node --input-type=module -e "import net from 'node:net';const s=net.createServer();s.listen($port,'127.0.0.1',()=>s.close())"
 bash scripts/isolated-worker.sh "$port" "$inspector" "$1" >".work/test-worker-$port.log" 2>&1 &
 pid=$!
 for i in {1..200}; do
  if ! kill -0 "$pid" 2>/dev/null;then break;fi
  if curl -fs --max-time 1 "$FARM_ORIGIN/api/health" | grep -q '"stage":"preview"';then return;fi
  sleep .2
 done
 echo "Local Worker unavailable. Check .work/test-worker-$port.log." >&2
 return 1
}
browser_tests(){
 local report=$1
 shift
 FARM_REPORT=".work/$report.json" node_modules/.bin/playwright test --output=".work/$report" "$@"
}

# Bash parses this entire function at startup. Changes made to this file
# during a 30-minute measurement cannot shift an unread command or its "fi".
run_local_acceptance() {
  unset FARM_VERSION FARM_ROSTER FARM_STRESS
  pnpm lint
  pnpm typecheck
  pnpm test | tee .work/check-device.log
  node scripts/test-evidence.mjs device
  python3 tests/android-config.py
  python3 tests/macos-release.py
  pnpm build
  bash scripts/bridge.sh
  bash scripts/peers.sh
  node scripts/bundle.mjs
  if [ "$quick" != 1 ];then
    bash scripts/clean-build.sh 2>&1 | tee .work/check-clean-build.log
    node scripts/test-evidence.mjs clean-build
  fi
  (cd bridge && go mod verify && go vet ./... && go test -v -race -count=1 ./...) | tee .work/check-bridge.log
  node scripts/test-evidence.mjs bridge
  if [ "$(uname)" = Darwin ] || [ -n "${FARM_HOST_RUST:-}" ];then
   (cd src-tauri && cargo fmt --all -- --check && cargo clippy --locked --tests -- -D warnings && cargo test --locked --lib) | tee .work/check-rust.log
   node scripts/test-evidence.mjs rust
  fi
  node tests/guard.mjs

  # The clean Vite output above is also the native package input. Only the
  # web release needs previous lazy chunks for tabs still running older HTML.
  node scripts/release-assets.mjs prepare local
  # Keep the server's per-address limits in force. Each group has its own
  # ephemeral SQLite databases and listens on loopback only.
  start_worker full
  pnpm run test:worker | tee .work/check-worker.log
  node scripts/test-evidence.mjs worker
  node scripts/public-smoke.mjs
  start_worker full
  browser_tests local
  node tests/accessibility.mjs --both
  node tests/lock.mjs
  FARM_STRESS=yes browser_tests lifecycle lifecycle.spec.ts --project=chromium
  start_worker full
  FARM_ROSTER=yes browser_tests roster pair.spec.ts --grep '02 separate'
  node --import tsx tests/competition.ts
  node scripts/evidence.mjs local .work/local.json .work/lifecycle.json .work/roster.json
  node scripts/contact.mjs local
  start_worker rtc
  RTC_ROUNDS="${RTC_ROUNDS:-20}" RTC_SECONDS="${RTC_SECONDS:-3}" node tests/rtc.mjs
  if [ "$quick" != 1 ];then node tests/rtc.mjs --soak;fi
  stop_worker
  unset FARM_ORIGIN
  if [ "$quick" != 1 ] && [ "${FARM_NATIVE:-1}" != 0 ];then
   if [ "$(uname)" = Darwin ];then
    pnpm run build:mac
    if command -v xcodegen >/dev/null && xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1;then
     FARM_SKIP_WEB=1 bash scripts/ios.sh
     pnpm run test:ios
     FARM_SKIP_WEB=1 bash scripts/ios.sh device
    else
     echo 'Skipped iOS. Install Xcode, simulator runtime, Rust targets and XcodeGen.'
    fi
   fi
   if [ -n "${JAVA_HOME:-}" ] && [ -n "${ANDROID_HOME:-}" ] && [ -n "${NDK_HOME:-}" ];then
    pnpm run build:android
   else
    echo 'Skipped Android. See README for toolchain requirements.'
   fi
  fi
  echo "Selected local checks passed (FARM_QUICK=$quick)."
}
run_local_acceptance "$@"
