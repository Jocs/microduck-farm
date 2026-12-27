"""Check a release tag or package the staged, ad hoc signed macOS app."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import tomllib


def check_versions(tag):
    if not re.fullmatch(r"v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", tag):
        raise SystemExit("Expected a stable tag such as v0.1.0")
    version = tag[1:]
    tauri = json.loads(Path("src-tauri/tauri.conf.json").read_text())
    cargo = tomllib.loads(Path("src-tauri/Cargo.toml").read_text())["package"]
    locked = tomllib.loads(Path("src-tauri/Cargo.lock").read_text())["package"]
    versions = {
        "package.json": json.loads(Path("package.json").read_text())["version"],
        "src-tauri/tauri.conf.json": tauri["version"],
        "src-tauri/Cargo.toml": cargo["version"],
        "src-tauri/Cargo.lock": next((p["version"] for p in locked if p["name"] == cargo["name"]), None),
    }
    for path, value in versions.items():
        if value != version:
            raise SystemExit(f"{tag} does not match {path} ({value})")
    return tauri


def check_app(app, tauri):
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if (app.name != tauri["productName"] + ".app"
            or info["CFBundleIdentifier"] != tauri["identifier"]
            or info["CFBundleShortVersionString"] != tauri["version"]):
        raise SystemExit("The staged app does not match the release configuration")
    binary = app / "Contents/MacOS" / info["CFBundleExecutable"]
    if subprocess.check_output(["lipo", "-archs", binary], text=True).strip() != "arm64":
        raise SystemExit("Expected an Apple silicon executable")
    signature = subprocess.check_output(["codesign", "-dvv", app], stderr=subprocess.STDOUT, text=True)
    if "Signature=adhoc" not in signature.splitlines():
        raise SystemExit("Only ad hoc signed apps may be published by this workflow")
    subprocess.run(["codesign", "--verify", "--strict", "--deep", app], check=True)
    return binary.relative_to(app)


def package(tag, app, tauri):
    executable = check_app(app, tauri)
    destination = Path("artifacts/release") / tag
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        stage = Path(tmp)
        name = f"MicroDuck-Farm-{tauri['version']}-macos-arm64"
        dmg, zip_file, tarball = [stage / (name + ext) for ext in (".dmg", ".zip", ".tar.gz")]
        notices = stage / "THIRD-PARTY-NOTICES.txt"
        shutil.copyfile(app / "Contents/Resources" / notices.name, notices)
        if not notices.stat().st_size:
            raise SystemExit("Missing third-party notices")

        def run(*args):
            subprocess.run(args, check=True)

        def verify(folder):
            restored = folder / app.name
            if not (restored / executable).stat().st_mode & 0o100:
                raise SystemExit(f"Missing executable permission in {folder.name}")
            run("codesign", "--verify", "--deep", "--strict", restored)
            run("diff", "-qr", app, restored)

        # Plain unzip leaves AppleDouble sidecars inside the signed bundle unless
        # filesystem metadata is excluded. Check both common extraction paths.
        run("ditto", "-c", "-k", "--norsrc", "--keepParent", app, zip_file)
        run("unzip", "-q", zip_file, "-d", stage / "zip")
        verify(stage / "zip")
        run("ditto", "-x", "-k", zip_file, stage / "ditto")
        verify(stage / "ditto")

        run("/usr/bin/tar", "--no-mac-metadata", "--uid", "0", "--gid", "0", "--uname", "root",
            "--gname", "wheel", "-czf", tarball, "-C", app.parent, app.name)
        (stage / "tar").mkdir()
        run("/usr/bin/tar", "-xzf", tarball, "-C", stage / "tar")
        verify(stage / "tar")

        image = stage / "image"
        run("ditto", app, image / app.name)
        (image / "Applications").symlink_to("/Applications")
        run("hdiutil", "create", "-quiet", "-fs", "HFS+", "-format", "UDZO", "-volname",
            tauri["productName"], "-srcfolder", image, dmg)
        mount = stage / "mounted"
        run("hdiutil", "attach", "-quiet", "-readonly", "-nobrowse", "-mountpoint", mount, dmg)
        try:
            verify(mount)
            if (mount / "Applications").readlink() != Path("/Applications"):
                raise SystemExit("Invalid Applications link in DMG")
        finally:
            run("hdiutil", "detach", "-quiet", mount)

        assets = [dmg, zip_file, tarball, notices]
        sums = stage / "SHA256SUMS"
        with sums.open("w", encoding="ascii") as manifest:
            for asset in assets:
                with asset.open("rb") as f:
                    digest = hashlib.file_digest(f, "sha256").hexdigest()
                manifest.write(f"{digest}  {asset.name}\n")
        for asset in [*assets, sums]:
            asset.replace(destination / asset.name)
    print(f"Verified macOS release files in {destination}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="only validate tag and versions")
    mode.add_argument("--app", type=Path, help="package a staged app from scripts/macos.sh")
    args = parser.parse_args()
    config = check_versions(args.tag)
    if args.app:
        package(args.tag, args.app, config)
