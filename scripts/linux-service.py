"""Boot an unconnected ARM64 guest over a disposable overlay. Never run the installer on this host."""
from pathlib import Path
import datetime
import hashlib
import json
import os
import platform
import shutil
import subprocess
import tempfile
import textwrap

ROOT = Path(__file__).resolve().parent.parent
os.chdir(ROOT)
os.umask(0o077)
IMG = Path(os.environ.get("FARM_VM_IMAGE", ".work/vm/ubuntu.img")).resolve()
PIN = "7796da5675bf13d2a9b7308b51b655433c4d405b5740994c75bab60ecb72b200"
BASE = Path(os.environ.get("FARM_QEMU_FIRMWARE", "/opt/homebrew/share/qemu"))
BRIDGE = ROOT / "artifacts/duck-bridge-linux-arm64"


def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def main():
    if not IMG.is_file() or checksum(IMG) != PIN:
        raise SystemExit("Provide the pinned Ubuntu Minimal Noble arm64 image described in docs/TESTS.md")
    origin = json.loads(subprocess.check_output(["qemu-img", "info", "--output=json", IMG]))
    if origin["format"] != "qcow2" or origin.get("backing-filename"):
        raise SystemExit("Standalone qcow2 required")
    Path(".work").mkdir(exist_ok=True)
    output = Path("docs/evidence")
    output.mkdir(exist_ok=True, parents=True)
    gz = BRIDGE.with_suffix(".gz")
    package = checksum(BRIDGE)
    started = datetime.datetime.now(datetime.timezone.utc)
    with tempfile.TemporaryDirectory(dir=".work", prefix="guest-") as tmp:
        base = Path(tmp).resolve()
        media = base / "seed"
        media.mkdir()
        boot = """set -eu
        trap 'systemctl poweroff --no-block' EXIT
        test -e /dev/virtio-ports/farm.evidence
        exec >/dev/virtio-ports/farm.evidence 2>&1
        echo FARM_BOOT
        mkdir -p /run/farm-test
        mount -o ro /dev/vdb /run/farm-test
        python3 -I /run/farm-test/guest.py
        """
        (media / "meta-data").write_text("instance-id: farm-offline-v1\nlocal-hostname: farm-sandbox\n")
        (media / "network-config").write_text("version: 2\nethernets: {}\n")
        (media / "user-data").write_text(
            "#cloud-config\nssh_genkeytypes: []\nssh_quiet_keygen: true\n"
            "ssh_publish_hostkeys:\n  enabled: false\nruncmd:\n - |\n" +
            textwrap.indent("\n".join(line.strip() for line in boot.splitlines()), "    ") + "\n"
        )
        (media / "bridge.sha256").write_text(package)
        (media / "transfer.sh").write_text(
            Path("src-tauri/src/transfer.sh").read_text().replace("@ARCHIVE@", checksum(gz))
            .replace("@IMAGE@", package).replace("@SIZE@", str(gz.stat().st_size))
        )
        shutil.copyfile("tests/vm/guest.py", media / "guest.py")
        shutil.copyfile(gz, media / "bridge.gz")
        subprocess.run(["xorriso", "-as", "mkisofs", "-quiet", "-V", "cidata", "-J", "-R", "-o", base / "seed.iso", media], check=True)
        subprocess.run(["qemu-img", "create", "-q", "-f", "qcow2", "-F", "qcow2", "-b", IMG, base / "work.qcow2", "4G"], check=True)
        shutil.copyfile(BASE / "edk2-arm-vars.fd", base / "vars.fd")
        hv = platform.system() == "Darwin" and platform.machine() == "arm64"
        # Give the test a dedicated virtio port. ttyAMA0 belongs to systemd's
        # login prompt, which can reopen the console during restart stress.
        log = Path(".work/guest.log").resolve()
        serial = Path(".work/guest-boot.log")
        log.write_bytes(b"")
        command = [
            "qemu-system-aarch64", "-machine", "virt,gic-version=3", "-accel", "hvf" if hv else "tcg",
            "-cpu", "host" if hv else "max", "-smp", "2", "-m", "1536",
            "-display", "none", "-monitor", "none", "-serial", "stdio", "-nic", "none", "-no-reboot",
            "-device", "virtio-serial-pci", "-chardev", f"file,id=results,path={str(log).replace(',', ',,')}",
            "-device", "virtserialport,chardev=results,name=farm.evidence",
            "-drive", f"if=pflash,format=raw,readonly=on,file={BASE / 'edk2-aarch64-code.fd'}",
            "-drive", f"if=pflash,format=raw,file={base / 'vars.fd'}",
            "-drive", f"if=none,id=system,file={base / 'work.qcow2'},format=qcow2",
            "-device", "virtio-blk-pci,drive=system,bootindex=1",
            "-drive", f"if=none,id=seed,file={base / 'seed.iso'},format=raw,readonly=on",
            "-device", "virtio-blk-pci,drive=seed", "-device", "virtio-rng-pci",
        ]
        with serial.open("wb") as sink:
            subprocess.run(command, check=True, stdin=subprocess.DEVNULL, stdout=sink, stderr=sink, timeout=420 if hv else 900)
        records = [s.split("FARM_EVIDENCE ", 1)[1] for s in log.read_text(errors="replace").splitlines() if "FARM_EVIDENCE " in s]
        if not records:
            raise SystemExit("No test record. Inspect .work/guest.log")
        report = json.loads(records[-1])
        report.update(started=started.isoformat(), ended=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                      imageSha256=PIN, bridgeSha256=package, accelerator="HVF" if hv else "TCG",
                      host=platform.system(), qemu=subprocess.check_output(["qemu-system-aarch64", "--version"], text=True).splitlines()[0])
        if not report.get("ok"):
            raise SystemExit("Guest failed at " + report["step"] + ". Inspect .work/guest.log")
        (output / "linux-service.json").write_text(json.dumps(report, indent=2) + "\n")
        print("Unconnected ARM64 VM,", len(report["checks"]), "checks passed")


if __name__ == "__main__":
    main()
