"""Validate the cross-built PE, then create a portable zip and a user-level NSIS package."""
from pathlib import Path
import datetime
import gzip
import hashlib
import json
import lzma
import os
import re
import shutil
import struct
import subprocess
import zipfile
import zlib

work = Path(os.environ["CARGO_TARGET_DIR"]) / "x86_64-pc-windows-gnu/release"
zig = Path(os.environ["FARM_ZIG_DIR"])
package = Path("artifacts/windows")
app = package / "portable"
app.mkdir(parents=True, exist_ok=True)
exe = "microduck-farm.exe"
dll = "WebView2Loader.dll"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def call(*args):
    return subprocess.check_output(args, text=True).strip()


def inspect(binary):
    info = call("objdump", "-p", binary)
    assert "coff-x86-64" in info and "Windows GUI" in info
    assert all(item in info for item in ("NX_COMPAT", "DYNAMIC_BASE", "HIGH_ENTROPY_VA", ".rsrc", ".reloc"))
    code = binary.read_bytes()
    assert b"microduckfarm.dev" in code and str(Path.home()).encode() not in code
    assert "MicroDuck Farm".encode("utf-16le") in code
    imports = sorted(set(re.findall(r"DLL Name:\s+([^\s]+)", info)))
    assert dll in imports
    assert not any(x.lower().startswith(("libwinpthread", "libgcc", "libstdc++", "libunwind", "std-")) for x in imports)
    return imports


def verify_installer(path, payloads):
    """Check the exact output format of our NSIS 3 solid LZMA build, without executing it."""
    data = path.read_bytes()
    assert data.startswith(b"MZ")
    # NSIS checks the file excluding its first 512 bytes and trailing CRC.
    word = lambda buf, loc: struct.unpack_from("<I", buf, loc)[0]
    assert word(data, -4) == zlib.crc32(data[512:-4])
    base = data.index(b"\xef\xbe\xad\xdeNullsoftInst") - 4
    assert base > 0 and base + word(data, base + 24) == len(data)
    header = word(data, base + 20)
    pos = base + 28
    props = data[pos]
    size = word(data, pos + 1)
    assert 0 < size <= 64 * 1024 * 1024
    codec = {"id": lzma.FILTER_LZMA1, "lc": props % 9, "lp": props // 9 % 5,
             "pb": props // 45, "dict_size": size}
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_RAW, filters=[codec])
    stream = decoder.decompress(data[pos + 5:-4], max_length=128 * 1024 * 1024)
    assert decoder.eof and not decoder.unused_data and word(stream, 0) == header
    pos = header + 4
    blocks = []
    while pos < len(stream):
        end = pos + 4 + word(stream, pos)
        assert end <= len(stream)
        blocks.append(hashlib.sha256(stream[pos+4:end]).hexdigest())
        pos = end
    for p in payloads:
        assert blocks.count(sha(p)) == 1, f"Missing or duplicate NSIS payload: {p.name}"


imports = inspect(work / exe)
# Microsoft.Web.WebView2 1.0.3800.47, build/native/x64/WebView2Loader.dll.
# On a WebView2 SDK change, verify the loader and the accompanying license together.
assert sha(work / dll) == "86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5"
for file in (exe, dll):
    shutil.copyfile(work / file, app / file)
nsis = Path(shutil.which("makensis")).resolve().parent.parent / "share/nsis"
notices = [
    Path("public/notices.txt").read_bytes(),
    gzip.decompress(Path("docs/evidence/THIRD-PARTY-NATIVE.txt.gz").read_bytes()),
]
for source in (zig / "LICENSE", zig / "lib/libc/mingw/COPYING", zig / "lib/libunwind/LICENSE.TXT",
               nsis / "COPYING", nsis / "Docs/Modern UI 2/License.txt"):
    notices.append(source.read_bytes())
(app / "THIRD-PARTY.txt").write_bytes(b"\n\n".join(notices))
(app / "README.txt").write_text(
    "MicroDuck Farm 0.1.0 | Local Windows x64 preview\n\n"
    "Keep WebView2Loader.dll next to microduck-farm.exe. Extract the entire directory before opening the app.\n"
    "Microsoft Edge WebView2 Runtime is required. https://developer.microsoft.com/microsoft-edge/webview2/\n"
    "This unsigned build was cross-compiled on macOS. Windows runtime acceptance is pending.\n"
    "Try the demo to drive a simulated duck. Physical motion is locked. No robot is needed.\n"
    "Remove authorizations from Device settings before uninstalling. Deleting files does not revoke access.\n"
    "Guide: https://microduckfarm.dev/docs\n"
)
portable = package / "MicroDuck-Farm-x64-portable.zip"
files = [exe, dll, "README.txt", "THIRD-PARTY.txt"]
with zipfile.ZipFile(portable, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=8) as z:
    for name in files:
        z.write(app / name, "MicroDuck Farm/" + name)
with zipfile.ZipFile(portable) as z:
    assert z.testzip() is None
    assert all(z.read("MicroDuck Farm/" + name) == (app / name).read_bytes() for name in files)
installer = package / "MicroDuck-Farm-x64-setup.exe"
subprocess.run(["makensis", "-V2", "scripts/windows-installer.nsi"], check=True)
verify_installer(installer, [app / name for name in files])
deliverables = [portable, installer, app / exe, app / dll]
(package / "SHA256SUMS").write_text("".join(sha(p) + "  " + str(p.relative_to(package)) + "\n" for p in deliverables))
report = {
    "created": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "host": "macOS Apple Silicon",
    "target": "x86_64-pc-windows-gnu",
    "rust": call("rustc", "--version"),
    "zig": call(zig / "zig", "version"),
    "makensis": call("makensis", "-VERSION"),
    "loaderCheckedAgainst": "Microsoft.Web.WebView2/1.0.3800.47",
    "packaged": {str(p): {"sha256": sha(p), "bytes": p.stat().st_size} for p in deliverables},
    "checked": ["PE x86-64 GUI", "Windows resources", "ASLR", "high entropy VA", "NX", "loader",
                "portable zip contents", "NSIS CRC32", "NSIS LZMA unpack and all four payload hashes"],
    "imports": imports,
    "runtimeTested": False,
    "signed": False,
}
Path("docs/evidence/windows.json").write_text(json.dumps(report, indent=2) + "\n")
print("Windows cross-build and local packaging verified. Running on Windows still required.")
