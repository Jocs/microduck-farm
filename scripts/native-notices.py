"""Create the native dependency inventory from locked Cargo metadata and Go's ARM64 build graph."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tomllib

root = Path(__file__).resolve().parent.parent
os.chdir(root)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--macos", type=Path, metavar="FILE",
                    help="write combined macOS, embedded Bridge and UI notices to FILE only")
args = parser.parse_args()
evidence = Path("docs/evidence")
artifacts = Path("artifacts")
target_list = ["aarch64-apple-darwin", "aarch64-apple-ios", "aarch64-apple-ios-sim",
               "x86_64-pc-windows-gnu", "x86_64-pc-windows-msvc", "aarch64-linux-android"]
if args.macos:
    target_list = ["aarch64-apple-darwin"]
texts = {}
entries = {}


def note(data):
    if isinstance(data, Path):
        data = data.read_text(encoding="utf-8")
    data = data.replace("\r\n", "\n").strip()
    if len(data) < 8:
        raise ValueError("Empty notice")
    tag = hashlib.sha256(data.encode()).hexdigest()[:16]
    if tag in texts and texts[tag] != data:
        raise ValueError("Notice collision")
    texts[tag] = data
    return tag


def collect(folder):
    names = []
    for p in sorted(folder.iterdir()):
        if not re.match(r"^(licen[cs]e|unlicense|notice|copying|copyright|third[-_ ]party)([ ._-]|$)", p.name, re.I):
            continue
        if p.is_dir():
            names.extend(q for q in sorted(p.rglob("*")) if q.is_file() and q.suffix in {"", ".md", ".txt"})
        elif p.suffix.lower() not in {".rs", ".png"}:
            names.append(p)
    return {note(n) for n in names}


def cli(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs).strip()


def add(name, version, ecosystem, tags, targets, license_id="", source="", checksum=""):
    assert tags, "Missing license or attribution for " + name
    k = (ecosystem, name, version)
    item = entries.setdefault(k, dict(ecosystem=ecosystem, name=name, version=version,
                                     source=source, declared=license_id, notices=sorted(tags), targets=[]))
    if checksum:
        item["checksum"] = checksum
    item["targets"] = sorted(set(item["targets"]).union(targets))


cited = {}
for path in Path("docs/attribution").glob("*.json"):
    meta = json.loads(path.read_text())
    doc = path.with_suffix(".txt")
    assert meta["sha256"] == hashlib.sha256(doc.read_bytes()).hexdigest()
    for key in meta["packages"]:
        cited[key] = doc

lock = tomllib.loads(Path("src-tauri/Cargo.lock").read_text())
checks = {(p["name"], p["version"]): p.get("checksum", "") for p in lock["package"]}
sysroot = Path(cli("rustc", "--print", "sysroot")) / "share/doc/rust"
stdlib = sysroot / "COPYRIGHT-library.html"
add("Rust standard library", cli("rustc", "--version").split()[1], "toolchain",
    {note(sysroot / "licenses/Apache-2.0.txt"), note(sysroot / "licenses/MIT.txt"), note(stdlib)},
    target_list, source="https://www.rust-lang.org/policies/licenses")
graph = {}
for target in target_list:
    data = json.loads(cli("cargo", "metadata", "--manifest-path", "src-tauri/Cargo.toml",
                          "--locked", "--offline", "--format-version=1", "--filter-platform", target))
    for p in data["packages"]:
        if p["source"] is None:
            continue
        graph.setdefault(p["id"], (p, []))[1].append(target)
mpl = next(Path(p["manifest_path"]).parent / "LICENSE" for p, _ in graph.values() if p["name"] == "cssparser")
assert "Mozilla Public License Version 2.0" in mpl.read_text()
for p, targets in graph.values():
    name, ver = p["name"], p["version"]
    key = name + "@" + ver
    folder = Path(p["manifest_path"]).parent
    tags = collect(folder)
    if p.get("license_file"):
        tags.add(note(folder / p["license_file"]))
    if key in cited:
        tags.add(note(cited[key]))
    if name == "selectors":
        tags.add(note(mpl))
        tags.add(note("https://crates.io/crates/selectors/" + ver + "  Unmodified upstream source is available under MPL 2.0."))
    if name == "cesu8":
        tags.add(note("\n".join((folder / "src/lib.rs").read_text().splitlines()[:8])))
        tags.add(note(sysroot / "licenses/Apache-2.0.txt"))
    if name in {"block2", "dispatch2"} or name.startswith("objc2"):
        tags.add(note("objc2 project, Mads Marquart and contributors, https://github.com/madsmtm/objc2"))
        tags.add(note(sysroot / "licenses/MIT.txt"))
    add(name, ver, "cargo", tags, targets, p["license"], "https://crates.io/crates/" + name + "/" + ver,
        "sha256:" + checks[(name, ver)])

target = ["linux/arm64"]
if not args.macos:
    add("WebView2 SDK loader", "1.0.3800.47", "windows",
        {note(Path("docs/attribution/WebView2-" + kind + ".txt")) for kind in ("LICENSE", "NOTICE")},
        ["x86_64-pc-windows-gnu", "x86_64-pc-windows-msvc"],
        source="https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47")
goroot = Path(cli("go", "env", "GOROOT", cwd="bridge"))
add("Go standard library", cli("go", "env", "GOVERSION", cwd="bridge"), "toolchain",
    {note(goroot / "LICENSE"), note(goroot / "PATENTS")}, target, source="https://go.dev/")
mods = cli("go", "list", "-mod=readonly", "-deps", "-f",
           "{{if and .Module (not .Module.Main)}}{{.Module.Path}} {{.Module.Version}} {{.Module.Dir}}{{end}}",
           "./cmd/bridge", cwd="bridge", env={**os.environ, "GOOS": "linux", "GOARCH": "arm64", "CGO_ENABLED": "0"})
go_sums = {tuple(line.split()[:2]): line.split()[2] for line in Path("bridge/go.sum").read_text().splitlines()}
for line in sorted(set(mods.splitlines())):
    if not line:
        continue
    name, ver, directory = line.split(" ", 2)
    add(name, ver, "go", collect(Path(directory)), target, source="https://pkg.go.dev/" + name + "@" + ver,
        checksum=go_sums[(name, ver)])

ordered = [entries[k] for k in sorted(entries)]
index = dict(scope="ARM64 Linux Bridge dependencies and Cargo dependency graphs including build tools. Target inclusion is not a build result.",
             targets=target_list+target, packages=ordered)
output = ["MicroDuck Farm · native dependency notices", index["scope"]]
for p in ordered:
    output.append(" ".join([p["name"], p["version"], p["declared"] or "", p["source"] or "", " ".join(p["notices"])]))
for k in sorted(texts):
    output.append("\n" + "=" * 64 + "\n" + k + "\n\n" + texts[k])
buf = ("\n".join(output) + "\n").encode()
if args.macos:
    args.macos.write_bytes(Path("public/notices.txt").read_bytes() + b"\n\n" + buf)
else:
    evidence.mkdir(exist_ok=True, parents=True)
    artifacts.mkdir(exist_ok=True)
    evidence.joinpath("native-inventory.json").write_text(json.dumps(index, indent=2) + "\n")
    artifacts.joinpath("THIRD-PARTY-NATIVE.txt").write_bytes(buf)
    evidence.joinpath("THIRD-PARTY-NATIVE.txt.gz").write_bytes(gzip.compress(buf, mtime=0))
print(len(entries), "inventory entries,", len(texts), "distinct notices")
