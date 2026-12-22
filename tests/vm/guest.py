"""Test only inside the disposable, network-free QEMU VM created by scripts/linux-service.py."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
import hashlib
import http.client
import json
import os
import platform
import socket
import ssl
import subprocess
import threading
import time
import traceback

MEDIA = Path("/run/farm-test")
ROOT = Path("/opt/microduck-farm")
IDENTITY = Path("/var/lib/microduck-farm/identity")
DUCK = "duck-farm-bridge.service"
GUARD = "duck-farm-guard.service"
REPORT = {"ok": False, "checks": []}
METHODS = []


def check(name):
    REPORT["step"] = name
    print("FARM_CHECK", name, flush=True)
    REPORT["checks"].append(name)


def require(value):
    if not value:
        raise RuntimeError("check failed")


def ctl(*args, ok=True):
    p = subprocess.run(["systemctl", *args], capture_output=True, text=True, timeout=40)
    if ok:
        require(p.returncode == 0)
    return p.stdout.strip()


def transfer(op, fail=False, truncate=False):
    program = (MEDIA / "transfer.sh").read_text().replace("@OP@", op)
    body = (MEDIA / "bridge.gz").read_bytes()
    p = subprocess.run(["/bin/sh", "-c", program], input=body[:128] if truncate else body,
                       capture_output=True, timeout=80)
    if fail:
        require(p.returncode != 0)
        return p.returncode, p.stderr.decode(errors="replace")
    if p.returncode:
        print("transfer failed", op, p.returncode, flush=True)
        raise RuntimeError("transfer failed")
    events = p.stdout.decode().splitlines()
    require(events[:2] == ["checking", "verified"])
    if op != "probe":
        require(events[2] == "applying")
    return json.loads(events[-1])


class Original(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        METHODS.append(self.command)
        out = {
            "/api/mobile/health": {"version": "V340", "ready": True},
            "/api/mobile/hello": {},
            "/api/mobile/skills": {"skills": [{"name": "hello"}]},
            "/api/mobile/status": {"online": True, "firmware": "control.128", "servo_sample_fresh": True,
                                  "servo_sample_age_ms": 66, "servo_online": 15, "servo_total": 15,
                                  "battery_v": 7.49, "hottest_servo_c": 52, "cpu_percent": 42,
                                  "imu_ready": True, "controlled": False, "physical_gamepad": False,
                                  "input_mode": "idle", "phase": "Holding"},
        }.get(self.path)
        require(out is not None)
        self.send_response(200)
        self.send_header("Content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(out).encode())

    def do_POST(self):
        METHODS.append(self.command)
        self.send_error(405)


def lan(auth, op, session="", body=None, expected=200, *, address="127.0.0.1"):
    # Use the real generated root, certificate, host name and TLS stack.
    host = auth["id"] + ".duck.local"
    ctx = ssl.create_default_context(cadata=auth["root"])
    ctx.minimum_version = ssl.TLSVersion.TLSv1_3
    c = http.client.HTTPSConnection(host, 47631, timeout=4, context=ctx)
    with socket.create_connection((address, 47631), timeout=3) as sock:
        c.sock = ctx.wrap_socket(sock, server_hostname=host)
        try:
            c.request("POST", "/" + op, json.dumps(body or {}), {
                "Authorization": "Bearer " + auth["credential"], "X-Farm-Session": session,
                "Content-Type": "application/json",
            })
            r = c.getresponse()
            require(r.status == expected)
            if expected == 200:
                return json.loads(r.read())
        finally:
            c.close()


def pid(unit):
    return int(ctl("show", unit, "-p", "MainPID", "--value"))


def test():
    require(__debug__ and os.geteuid() == 0 and Path(__file__).resolve() == MEDIA / "guest.py")
    require(os.path.ismount(MEDIA) and os.statvfs(MEDIA).f_flag & os.ST_RDONLY)
    require(platform.machine() == "aarch64" and platform.node() == "farm-sandbox")
    require(os.listdir("/sys/class/net") == ["lo"] and not ROOT.exists() and not IDENTITY.exists())
    require(not any(Path("/etc/systemd/system", unit).exists() for unit in (DUCK, GUARD)))
    check("Isolated guest with loopback only")
    REPORT.update(platform=platform.freedesktop_os_release()["PRETTY_NAME"], kernel=platform.release(),
                  arch=platform.machine(), systemd=ctl("--version").splitlines()[0], networks=["lo"])
    server = HTTPServer(("127.0.0.1", 8091), Original)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    fixture = Path("/opt/reference-fixture")
    fixture.mkdir()
    calibration, model = fixture / "calibration", fixture / "model"
    calibration.write_bytes(os.urandom(96))
    model.write_bytes(os.urandom(1024))
    originals = calibration.read_bytes(), model.read_bytes()
    check("Uninstalled preflight with a read-only V340 loopback reference")
    probe = transfer("probe")
    require(probe["supported"] and probe["privileged"] and probe["motion"] and not probe["active"])
    require(probe["app"] == "V340" and probe["firmware"] == "control.128")
    check("Transfer interruption rejected before installation")
    rc, _ = transfer("install", fail=True, truncate=True)
    require(rc == 65 and not ROOT.exists() and not IDENTITY.exists())
    check("Install and verify the actual ARM64 package")
    require("Healthy" in transfer("install")["message"])
    active = ROOT / "current"
    slot = active.resolve()
    require(hashlib.sha256((active / "duck-bridge").read_bytes()).hexdigest() == (MEDIA / "bridge.sha256").read_text())
    require(IDENTITY.stat().st_mode & 0o777 == 0o600)
    for unit in [DUCK, GUARD]:
        require(ctl("is-active", unit) == "active" and ctl("is-enabled", unit) == "enabled")
        require(ctl("show", unit, "-p", "DynamicUser", "--value") == "yes")
        require(ctl("show", unit, "-p", "NoNewPrivileges", "--value") == "yes")
        require(Path("/proc", str(pid(unit))).stat().st_uid != 0)
    check("Repeat installation keeps one active pair and stable identity")
    ids = (pid(DUCK), pid(GUARD))
    require("Already installed" in transfer("install")["message"])
    require((pid(DUCK), pid(GUARD)) == ids and active.resolve() == slot)
    auth = transfer("bind")
    require(transfer("probe")["active"])
    check("Pinned TLS 1.3 session, read-only telemetry and denied motion")
    session = lan(auth, "open")["session"]
    d = lan(auth, "state", session)["duck"]
    require(d["id"] == auth["id"] and not d["simulated"] and d["app"] == "V340" and d["volts"] == 7.49)
    require(d["reportedJoints"] == 15 and all(j["actual"] is None for j in d["joints"]))
    packet = dict(v=1, id="safety", duck=d["id"], session=session, gen=d["gen"], seq=1,
                  at=d["now"], ttl=950, op="claim", data={"confirm": True})
    refusal = lan(auth, "intent", session, packet)["receipt"]
    require(refusal["stage"] == "rejected" and "Hardware locked" in refusal["reason"])
    require(lan(auth, "close", session)["closed"])
    lan(auth, "state", session, expected=403)
    check("Change private address on isolated loopback, retain pinned identity and viewing only")
    # The disposable guest has no network card. Only the guest's loopback
    # receives these private addresses. Never use DNS or reach a real LAN.
    for address in ("10.77.42.10", "10.77.42.20"):
        require(os.listdir("/sys/class/net") == ["lo"])
        rule = [address + "/32", "dev", "lo"]
        subprocess.run(["ip", "addr", "add", *rule], check=True, timeout=4)
        try:
            moved = lan(auth, "open", address=address)["session"]
            state = lan(auth, "state", moved, address=address)["duck"]
            require(state["id"] == auth["id"] and state["volts"] == 7.49)
            require(not state.get("owner") and not state.get("mode"))
            require(lan(auth, "close", moved, address=address)["closed"])
            lan(auth, "state", moved, expected=403, address=address)
        finally:
            subprocess.run(["ip", "addr", "delete", *rule], check=True, timeout=4)
    require(transfer("bind") == auth)
    check("Terminate Bridge 20 times, preserve the guard and reject prior sessions")
    REPORT["bridgeRestartsMs"] = []
    for _ in range(20):
        session = lan(auth, "open")["session"]
        old = pid(DUCK)
        started = time.monotonic()
        ctl("kill", "--kill-whom=main", "--signal=SIGKILL", DUCK)
        for _ in range(70):
            time.sleep(0.2)
            if pid(DUCK) not in (0, old) and ctl("is-active", DUCK, ok=False) == "active":
                break
        elapsed = round((time.monotonic() - started) * 1000)
        require(pid(GUARD) == ids[1] and pid(DUCK) not in (0, old) and transfer("probe")["active"])
        require(transfer("bind") == auth)
        lan(auth, "state", session, expected=403)
        REPORT["bridgeRestartsMs"].append(elapsed)
    check("Loss of the independent monitor resets Bridge and invalidates sessions")
    session = lan(auth, "open")["session"]
    old = pid(DUCK)
    started = time.monotonic()
    ctl("kill", "--kill-whom=main", "--signal=SIGKILL", GUARD)
    for _ in range(70):
        time.sleep(0.2)
        if pid(DUCK) not in (0, old) and pid(GUARD) not in (0, ids[1]) and ctl("is-active", DUCK, ok=False) == "active":
            break
    REPORT["guardRestartMs"] = round((time.monotonic() - started) * 1000)
    require(pid(GUARD) not in (0, ids[1]) and pid(DUCK) not in (0, old) and transfer("probe")["active"])
    require(transfer("bind") == auth)
    lan(auth, "state", session, expected=403)
    check("Failed service start automatically restores the earlier slot")
    other = ROOT / ("green" if slot.name == "blue" else "blue")
    other.mkdir(exist_ok=True)
    failure = other / "vm-test-failure"
    failure.touch()
    drop = Path("/run/systemd/system", DUCK + ".d")
    drop.mkdir()
    (drop / "vm-test.conf").write_text("[Service]\nExecStartPre=/usr/bin/test ! -e /opt/microduck-farm/current/vm-test-failure\n")
    _, error = transfer("upgrade", fail=True)
    require("previous service restored" in error and active.resolve() == slot)
    require(transfer("bind") == auth)
    (drop / "vm-test.conf").unlink()
    failure.unlink()
    ctl("daemon-reload")
    check("Retry upgrade, verify alternate slot, explicitly roll back")
    require("Healthy" in transfer("upgrade")["message"] and active.resolve() == other)
    require(transfer("probe")["previous"] and transfer("bind") == auth)
    require("Healthy" in transfer("rollback")["message"] and active.resolve() == slot)
    check("Reject a modified service file before scheduling a rollback")
    before = pid(DUCK), pid(GUARD)
    (other / DUCK).write_text("[Unit]\nDescription=corrupt test image\n")
    _, error = transfer("rollback", fail=True)
    require("no verified rollback" in error and slot == active.resolve() and before == (pid(DUCK), pid(GUARD)))
    check("Rotate manager authorization and reject the former grant offline")
    transfer("recover")
    rotated = transfer("bind")
    require(rotated["id"] == auth["id"] and rotated["credential"] != auth["credential"])
    lan(auth, "open", expected=403)
    require(lan(rotated, "open")["id"] == auth["id"])
    check("Uninstall offline, retain the reference service and calibration")
    message = transfer("uninstall")["message"]
    require("cloud cleanup pending" in message)
    require(not IDENTITY.exists() and not ROOT.exists())
    for unit in [DUCK, GUARD]:
        require(ctl("is-active", unit, ok=False) != "active")
        require(not os.path.lexists("/etc/systemd/system/" + unit))
    require("Already absent" in transfer("uninstall")["message"])
    try:
        with socket.create_connection(("127.0.0.1", 47631), timeout=2):
            raise RuntimeError("unexpected listener")
    except ConnectionRefusedError:
        pass
    require(transfer("probe")["motion"])
    require(originals == (calibration.read_bytes(), model.read_bytes()))
    require(len(METHODS) > 15 and set(METHODS) == {"GET"})
    REPORT.update(readOnlyQueries=len(METHODS), ok=True, step="complete")


if __name__ == "__main__":
    try:
        test()
    except Exception as exc:
        REPORT.update(error=type(exc).__name__, line=traceback.extract_tb(exc.__traceback__)[-1].lineno)
        if os.path.ismount(MEDIA) and platform.node() == "farm-sandbox":
            subprocess.run(["journalctl", "--no-pager", "-n", "28", "-u", DUCK, "-u", GUARD])
    print("FARM_EVIDENCE " + json.dumps(REPORT, separators=(",", ":")), flush=True)
