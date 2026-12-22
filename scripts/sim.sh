#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
if ! command -v ffmpeg >/dev/null; then printf '%s\n' 'Install FFmpeg with libvpx support to run the standalone device.' >&2; exit 1; fi
bash scripts/peers.sh
dir=$(mktemp -d /tmp/farm-sim.XXXXXXXX)
artifacts/lease-guard "$dir" &
guard=$!
trap 'kill "$guard" 2>/dev/null || true; wait "$guard" || true; rm -rf "$dir"' EXIT
for index in {1..120}; do
 if [ -S "$dir/watch.sock" ];then break;fi
 sleep .05
done
FARM_SIM_GUARD="$dir/watch.sock" node --import tsx src/simulator/index.ts "$@"
