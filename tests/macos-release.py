"""Exercise the actual tag validator without requiring Xcode or a signing key."""
from pathlib import Path
import subprocess
import sys
import tempfile


script = Path("scripts/macos-release.py").resolve()
files = {
    "package.json": '{"version": "1.20.3"}',
    "src-tauri/tauri.conf.json": '{"version": "1.20.3"}',
    "src-tauri/Cargo.toml": '[package]\nname = "farm"\nversion = "1.20.3"',
    "src-tauri/Cargo.lock": '[[package]]\nname = "farm"\nversion = "1.20.3"',
}


def check(tag, expected_error=None):
    result = subprocess.run([sys.executable, script, tag, "--check"], cwd=root,
                            capture_output=True, text=True)
    if expected_error is None:
        assert result.returncode == 0, result.stderr
    else:
        assert result.returncode != 0 and expected_error in result.stderr, (tag, result.stderr)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root / "src-tauri").mkdir()
    for file, content in files.items():
        (root / file).write_text(content)
    check("v1.20.3")
    for bad in ["1.20.3", "v1.20", "v1.20.3-rc.1", "v1.20.3+local", "v01.20.3", "v1.20.3/other"]:
        check(bad, "stable tag")
    for file, content in files.items():
        (root / file).write_text(content.replace("1.20.3", "1.20.4"))
        check("v1.20.3", file)
        (root / file).write_text(content)
    assert not (root / "artifacts").exists()
print("Verified stable tags and all four app version sources")
