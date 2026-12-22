#!/usr/bin/env bash
# Exercise the same manager and standalone simulator used by the manual demo.
# All four processes have a private loopback origin and ephemeral credentials.
set -euo pipefail
umask 077
source scripts/tools.sh
root="$PWD"
if [ "${1:-}" = "--build" ]; then
  pnpm build
  bash scripts/peers.sh
fi
test -x artifacts/peer && test -x artifacts/lease-guard && test -f dist/index.html || {
  echo "Build the web assets and local peers before running the manager test." >&2
  exit 1
}
work=$(mktemp -d /tmp/farm-manager.XXXXXXXX)
worker=''
guard=''
duck=''
manager=''
cleanup() {
  for child in "$manager" "$duck" "$guard" "$worker"; do
    if [ -n "$child" ]; then
      kill -TERM "$child" 2>/dev/null || true
      wait "$child" || true
    fi
  done
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Work outside .work/sim, even if the developer already uses a duck named Pip.
ln -s "$root/artifacts" "$work/artifacts"
ln -s "$root/node_modules" "$work/node_modules"
read -r port inspector < <(python3 - <<'PY'
import socket
with socket.socket() as app, socket.socket() as inspector:
    for s in (app, inspector):
        s.bind(("127.0.0.1", 0))
    print(app.getsockname()[1], inspector.getsockname()[1])
PY
)
export FARM_ORIGIN="http://127.0.0.1:$port"
bash scripts/isolated-worker.sh "$port" "$inspector" full >"$work/worker.log" 2>&1 &
worker=$!
for i in {1..150}; do
  kill -0 "$worker" 2>/dev/null || break
  if curl -fs --max-time 1 "$FARM_ORIGIN/api/health" | grep -q '"stage":"preview"'; then break; fi
  sleep .2
done
kill -0 "$worker" && curl -fs --max-time 2 "$FARM_ORIGIN/api/health" | grep -q '"stage":"preview"' || {
  echo "Isolated Worker did not start." >&2
  exit 1
}
artifacts/lease-guard "$work" >"$work/guard.log" 2>&1 &
guard=$!
for i in {1..100}; do
  if [ -S "$work/watch.sock" ]; then break; fi
  sleep .05
done
test -S "$work/watch.sock"
(cd "$work" && FARM_SIM_GUARD="$work/watch.sock" exec node --import tsx "$root/src/simulator/index.ts" Pip) >"$work/device.log" 2>&1 &
duck=$!
for i in {1..150}; do
  kill -0 "$duck" 2>/dev/null || break
  if grep -q 'simulation connected' "$work/device.log"; then break; fi
  sleep .1
done
grep -q 'simulation connected' "$work/device.log" || {
  echo "Simulator did not connect to the isolated Worker." >&2
  exit 1
}
(cd "$work" && exec node "$root/scripts/manage.mjs" Pip) >"$work/manager.log" 2>&1 &
manager=$!
for i in {1..100}; do
  kill -0 "$manager" 2>/dev/null || break
  if grep -q 'Local simulator manager' "$work/manager.log"; then break; fi
  sleep .05
done
FARM_MANAGER=$(awk '/^Local simulator manager / {print $NF; exit}' "$work/manager.log")
export FARM_MANAGER
mkdir -p docs/evidence
node tests/manager.mjs
echo "Loopback manager, simulator, control, video and revocation checks passed."
