"""Compile Farm's plugin and the locked Tauri Android sources using public JVM libraries.

This extra host-side check cannot produce a DEX, APK or Android runtime result.
Uses Python 3.11+, curl, a Java 21 runtime and the Cargo sources from cargo fetch.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import tomllib
import zipfile
from datetime import datetime, timezone

if not __debug__:
    raise SystemExit("Run without Python optimization so all integrity checks are enabled.")

def now():
    return datetime.now(timezone.utc).isoformat()

def digest(file):
    with file.open("rb") as fp:
        return hashlib.file_digest(fp, "sha256").hexdigest()

def fetch(coordinate, expected):
    group, name, version, *pack = coordinate.split(":")
    ext = (pack or ["jar"])[0]
    filename = f"{name}-{version}.{ext}"
    assert ext in ("aar", "jar") and re.fullmatch(r"[A-Za-z0-9_.-]+", filename)
    target = cache / filename
    if not target.exists():
        prefix = ("https://dl.google.com/dl/android/maven2/" if group.startswith("androidx.")
                  else "https://repo.maven.apache.org/maven2/")
        address = prefix + "/".join((group.replace(".", "/"), name, version, filename))
        with tempfile.TemporaryDirectory(dir=cache) as directory:
            part = Path(directory) / filename
            subprocess.run(["curl", "--proto", "=https", "-fsSL", "--retry", "2",
                            "--max-time", "480", "-o", part, address], check=True)
            assert digest(part) == expected, f"Download checksum mismatch for {filename}"
            part.replace(target)
    assert digest(target) == expected, f"Cached checksum mismatch for {filename}"
    if ext == "aar":
        with zipfile.ZipFile(target) as archive:
            classes = work / (name + ".jar")
            classes.write_bytes(archive.read("classes.jar"))
        return classes
    return target

def run(*args):
    result = subprocess.run([java, "-XX:ActiveProcessorCount=2", "-XX:+UseSerialGC", "-Xmx900m",
                             *args], text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if result.returncode:
        print(result.stdout)
        raise SystemExit(result.returncode)
    return result.stdout

started = now()
java = os.path.join(os.environ["JAVA_HOME"], "bin", "java") if os.getenv("JAVA_HOME") else shutil.which("java")
if not java:
    raise SystemExit("Provide Java 21 via JAVA_HOME or PATH.")
runtime = run("-version").splitlines()[0]
lock = Path("scripts/android-kotlin-lock.json")
artifacts = json.loads(lock.read_text())
cargo = Path(os.getenv("CARGO_HOME", Path.home() / ".cargo"))
cargo_lock = tomllib.loads(Path("src-tauri/Cargo.lock").read_text())
version = next(p["version"] for p in cargo_lock["package"] if p["name"] == "tauri")
source = next((cargo / "registry/src").glob(f"*/tauri-{version}/mobile/android/src/main/java"), None)
if not source:
    raise SystemExit("Fetch the locked Tauri sources with cargo fetch --locked --manifest-path src-tauri/Cargo.toml.")
plugin = Path("src-tauri/android/FarmVaultPlugin.kt")
test = Path("tests/FarmVaultContract.kt")
cache = Path(os.getenv("FARM_KOTLIN_CACHE", ".work/android-jvm"))
cache.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix="farm-kotlin-") as directory:
    work = Path(directory)
    jars = {key: fetch(key, sha) for key, sha in artifacts.items()}
    compiler = os.pathsep.join(str(file) for key, file in jars.items() if key.startswith("org.jetbrains"))
    libraries = os.pathsep.join(str(file) for key, file in jars.items() if
                                not key.startswith("org.jetbrains.kotlin") or ":kotlin-stdlib:" in key)
    # Android Gradle Plugin normally emits this single build constant.
    config = work / "BuildConfig.kt"
    config.write_text("package app.tauri\nobject BuildConfig { const val DEBUG: Boolean = true }\n")
    classes = work / "classes"
    log = run("-cp", compiler, "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
              "-version", "-jvm-target", "1.8", "-no-stdlib", "-no-reflect",
              "-classpath", libraries, "-d", classes, source, config, plugin, test)
    entry = classes / "dev/microduckfarm/app/FarmVaultPlugin.class"
    assert entry.read_bytes()[:4] == bytes.fromhex("cafebabe")
    warnings = [x for x in log.splitlines() if ": warning:" in x]
    assert not any("FarmVault" in message for message in warnings)
    result = run("-cp", str(classes) + os.pathsep + libraries, "checks.FarmVaultContract")
    assert result.strip() == "FarmVaultPlugin JVM contract passed"
    evidence = {
        "started": started, "ended": now(), "scope": "Host JVM compilation and reflection only",
        "java": runtime, "compiler": log.splitlines()[0], "tauri": version,
        "androidTypes": next(k for k in artifacts if ":android-all:" in k),
        "compilerInputsVerified": len(jars), "lockSha256": digest(lock),
        "tauriKotlinFiles": len(list(source.rglob("*.kt"))),
        "tauriWarnings": len(warnings), "farmWarnings": 0,
        "pluginSha256": digest(plugin), "compiledSha256": digest(entry), "testSha256": digest(test),
        "compiled": True, "contract": result.strip(),
        "observed": ["plugin and Activity constructor", "LAN permission alias", "access(Invoke)",
                     "permission callback", "onPause and onDestroy signatures"],
        "apk": False, "runtimeTested": False,
    }
    report = Path("docs/evidence/android-kotlin.json")
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(evidence, indent=2) + "\n")
    print(result.strip(), f"with {len(warnings)} dependency warnings. No APK or device test.")
