#!/usr/bin/env python3
"""Adapt Cargo's GNU tool invocations to Zig 0.15.2 for the Windows x64 target."""
from pathlib import Path
import os
import sys

base = Path(os.environ["FARM_ZIG_DIR"])
zig = base / "zig"
name = Path(sys.argv[0]).name.removeprefix("x86_64-w64-mingw32-")
args = sys.argv[1:]
if name in {"dlltool", "ar", "ranlib"}:
    os.execv(zig, [str(zig), name, *args])
if name == "windres":
    options = []
    source = out = ""
    while args:
        flag = args.pop(0)
        if flag == "--input":
            source = args.pop(0)
        elif flag == "--output":
            out = args.pop(0)
        elif flag == "--include-dir":
            options.extend(("/i", args.pop(0)))
        elif flag.startswith(("-I", "-D")):
            options.append(flag)
        elif flag != "--output-format=coff":
            raise SystemExit("Unexpected resource compiler option")
    if not source or not out:
        raise SystemExit("Expected a Windows resource and an output file")
    rc = os.environ["FARM_RC"]
    os.execv(rc, [rc, str(base / "lib"), "/:output-format", "coff", "/:target", "x86_64", "/c",
                  "65001", "/i", str(base / "lib/libc/include/any-windows-any"),
                  *options, "/fo", out, "--", source])
if name not in {"cc", "c++", "gcc"}:
    raise SystemExit("Unsupported compiler tool")
cmd = [str(zig), "c++" if name == "c++" else "cc", "-target", "x86_64-windows-gnu"]
if "-Wl,--dynamicbase" in args:
    # Zig uses compiler-rt, LLVM libunwind and its own UCRT import libraries.
    # Its COFF linker sets ASLR, high entropy VA and NX by default. The
    # packaging step reads all three flags back from the final PE header.
    replacements = {
        "-fno-use-linker-plugin", "-Wl,--disable-auto-image-base", "-Wl,-Bstatic",
        "-Wl,-Bdynamic", "-lgcc_eh", "-l:libpthread.a", "-lmsvcrt", "-lmingwex",
        "-lmingw32", "-lgcc", "-Wl,--gc-sections", "-Wl,-O1", "-Wl,--strip-all",
        "-nodefaultlibs", "-lsynchronization", "-Wl,--dynamicbase",
        "-Wl,--high-entropy-va", "-Wl,--nxcompat",
    }
    cmd.extend(("-O2", "-s", "-lunwind"))
    for arg in args:
        if arg.startswith("-Wl,") and arg.endswith(".def"):
            cmd.append(arg[4:])
        elif arg not in replacements and not arg.startswith("-Wl,--out-implib,"):
            cmd.append(arg)
else:
    cmd.extend("--target=x86_64-windows-gnu" if s == "--target=x86_64-pc-windows-gnu" else s for s in args)
os.execv(zig, cmd)
