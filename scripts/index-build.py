"""Rebuild the staged sources in an empty directory, then compare actual outputs."""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import tempfile

def utc():
    return datetime.now(timezone.utc).isoformat()

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def files(directory):
    return {f.relative_to(directory).as_posix(): digest(f)
            for f in sorted(directory.rglob("*")) if f.is_file()}

def check(args, directory, **opts):
    exe = shutil.which(args[0])
    if not exe:
        raise SystemExit(f"Missing executable {args[0]}")
    subprocess.run([exe, *args[1:]], cwd=directory, check=True, **opts)

started = utc()
root = Path.cwd()
outputs = ("dist", "dist-native", "artifacts")
sources = ("src", "src-tauri", "bridge", "scripts", "tests", "public")
commands = [
    ["pnpm", "install", "--frozen-lockfile"],
    ["pnpm", "lint"], ["pnpm", "typecheck"], ["pnpm", "test"],
    ["pnpm", "run", "build:native"],
]
with tempfile.TemporaryDirectory(prefix="farm-index-") as name:
    checkout = Path(name)
    check(["git", "checkout-index", "-a", "--prefix=" + checkout.as_posix() + "/"], root)
    if any((checkout / path).exists() for path in (*outputs, "node_modules", ".work")):
        raise SystemExit("Unexpected build output tracked in the index")
    if not all((checkout / path).is_dir() for path in sources):
        raise SystemExit("Stage all project sources before checking their reproducibility")
    for args in commands:
        check(args, checkout)
    check(["go", "mod", "verify"], checkout / "bridge")
    check(["go", "vet", "./..."], checkout / "bridge")
    check(["cargo", "metadata", "--format-version", "1", "--locked", "--offline", "--no-deps"],
          checkout / "src-tauri", stdout=subprocess.DEVNULL)
    counts = {}
    for name in outputs[:2]:
        reference, actual = files(root / name), files(checkout / name)
        if not actual or reference != actual:
            raise SystemExit(f"{name} differs. Compare the staged tree to the working sources.")
        counts[name] = len(actual)
    binary = "duck-bridge-linux-arm64"
    sha = []
    for target in (binary, binary + ".gz"):
        result = digest(checkout / "artifacts" / target)
        if result != digest(root / "artifacts" / target):
            raise SystemExit(f"{target} does not match")
        sha.append(result)
    evidence = {
        "started": started, "finished": utc(),
        "source": "git checkout-index -a in an empty directory. No dist, artifacts, .work or local modules copied.",
        "checks": [" ".join(cmd) for cmd in commands] + ["go mod verify", "go vet ./...",
                  "cargo metadata --format-version 1 --locked --offline --no-deps"],
        "matchesWorkingBuild": dict(web=True, nativeResources=True, bridge=True, bridgeGzip=True),
        "filesCompared": counts, "sha256": sha,
    }
    record = root / "docs/evidence/index-build.json"
    record.parent.mkdir(exist_ok=True, parents=True)
    record.write_text(json.dumps(evidence, indent=2) + "\n")
    print("Rebuilt the staged tree. Web, native resources, ARM64 ELF and gzip are byte-identical.")
