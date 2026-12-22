#!/usr/bin/env bash
# Optional cross-build for Apple Silicon hosts. The standard CI build uses MSVC.
set -euo pipefail
source scripts/tools.sh
source scripts/native-paths.sh
umask 077
if [ "$(uname -ms)" != 'Darwin arm64' ];then echo 'Use a macOS arm64 host or the Windows build in CI.' >&2;exit 1;fi
export FARM_ZIG_DIR="${FARM_ZIG_DIR:-$PWD/.work/zigcc/ziglang}"
zig="$FARM_ZIG_DIR/zig"
if [ ! -x "$zig" ] || [ "$("$zig" version)" != '0.15.2' ];then
  echo 'Provide the Zig 0.15.2 directory in FARM_ZIG_DIR (with zig and lib).' >&2
  exit 1
fi
export SDKROOT="${FARM_MACOS_SDK:-$(xcrun --sdk macosx --show-sdk-path)}"
if [ -z "${FARM_MACOS_SDK:-}" ] && [ -d /Library/Developer/CommandLineTools/SDKs/MacOSX15.4.sdk ];then
  export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX15.4.sdk
fi
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}" CARGO_TARGET_DIR="$PWD/.work/win-cargo"
export ZIG_GLOBAL_CACHE_DIR="$PWD/.work/zigcache" ZIG_LOCAL_CACHE_DIR="$PWD/.work/ziglocal"
tools="$PWD/.work/windows-tools"
mkdir -p "$tools"
export FARM_RC="$tools/resinator" PATH="$tools:$PATH"
# Compile the bundled resource compiler for the host, linking the selected SDK.
"$zig" build-exe -O ReleaseFast -target aarch64-macos.15.0 --sysroot "$SDKROOT" -L/usr/lib -lc \
  --dep aro -Mroot="$FARM_ZIG_DIR/lib/compiler/resinator/main.zig" \
  -Maro="$FARM_ZIG_DIR/lib/compiler/aro/aro.zig" -femit-bin="$FARM_RC"
for name in cc gcc c++ ranlib ar dlltool windres;do
  ln -sf "$PWD/scripts/zig-tool.py" "$tools/x86_64-w64-mingw32-$name"
done
ln -sf "$PWD/scripts/zig-tool.py" "$tools/dlltool"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-cc
export CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-cc AR_x86_64_pc_windows_gnu=x86_64-w64-mingw32-ar
export CXX_x86_64_pc_windows_gnu=x86_64-w64-mingw32-c++
if [ "${FARM_SKIP_WEB:-}" != 1 ];then pnpm run build:native;fi
cargo build --manifest-path src-tauri/Cargo.toml --bin microduck-farm --target x86_64-pc-windows-gnu --features custom-protocol --locked --release
python3 scripts/windows-package.py
