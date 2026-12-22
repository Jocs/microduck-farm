#!/usr/bin/env bash
# Host-only Android Rust type check on macOS. No APK, native linking or runtime claim.
set -euo pipefail
source scripts/tools.sh
umask 077
mkdir -p .work/android-tools
export CARGO_TARGET_DIR="$PWD/.work/android-check"
export FARM_ZIG_DIR="${FARM_ZIG_DIR:-$PWD/.work/zigcc/ziglang}"
export CC_aarch64_linux_android="$(xcrun -f clang)"
export CFLAGS_aarch64_linux_android='--target=aarch64-linux-android26 -nostdlibinc -DRING_CORE_NOSTDLIBINC=1'
# Compile the dependency's freestanding C objects for 'check' only. Never
# apply these flags to a package. Android builds use their own NDK sysroot.
if command -v llvm-ar >/dev/null;then
  export AR_aarch64_linux_android="$(command -v llvm-ar)"
else
  test -x "$FARM_ZIG_DIR/zig" || { echo 'Set FARM_ZIG_DIR or put llvm-ar on PATH.' >&2; exit 1; }
  printf '%s\n' '#!/bin/sh' 'exec "$FARM_ZIG_DIR/zig" ar "$@"' > .work/android-tools/llvm-ar
  chmod +x .work/android-tools/llvm-ar
  export AR_aarch64_linux_android="$PWD/.work/android-tools/llvm-ar"
fi
python3 tests/android-config.py
args=(--manifest-path src-tauri/Cargo.toml --lib --locked --target aarch64-linux-android --features custom-protocol)
cargo check "${args[@]}"
cargo clippy "${args[@]}" -- -D warnings
mkdir -p docs/evidence
python3 - <<'PY'
from datetime import datetime, timezone
from pathlib import Path
import json
import subprocess

evidence = {
    "finished": datetime.now(timezone.utc).isoformat(),
    "scope": "Android Rust library type check and isolated manifest fixture on macOS. No SDK linking.",
    "target": "aarch64-linux-android",
    "rust": subprocess.check_output(["rustc", "--version"], text=True).strip(),
    "check": True,
    "clippy": True,
    "manifest": True,
    "apk": False,
    "runtimeTested": False,
}
Path("docs/evidence/android.json").write_text(json.dumps(evidence, indent=2) + "\n")
PY
