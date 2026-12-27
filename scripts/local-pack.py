"""Assemble verified local-only deliverables. Never upload a build or include signing secrets."""
from pathlib import Path
from io import BytesIO
import hashlib
import json
import os
import tempfile
import zipfile

root = Path("artifacts")
evidence = Path("docs/evidence")
version = json.loads(Path("package.json").read_text())["version"]
assert version == "0.1.0"
accepted = json.loads((evidence / "acceptance.json").read_text())
release = accepted["production"]
assert release["address"] == "https://microduckfarm.dev" and release["percent"] == 100
assert accepted["soak"]["seconds"] >= 1800 and not accepted["soak"]["interruptions"]
assert accepted["browser"]["production"]["version"] == release["version"]
native = accepted["native"]
win = json.loads((evidence / "windows.json").read_text())
name = f"MicroDuck-Farm-{version}-local"
output = root / (name + ".zip")
summary = """# MicroDuck Farm · 本地测试包

本包仅用于本地测试。没有可用实体鸭时，直接打开 https://microduckfarm.dev/app/demo 即可。
不需安装、账号、主机密码或真实设备。模拟器中按 Take control 接管，松开归零，STOP 结束行为。

从 https://microduckfarm.dev/#play 可进入探索、自主踢球、激光跟随与合唱。
在客户端的模拟控制台依次选 Activities 和 Auto soccer，设置球位，勾选场地确认，再按 Take control of Pip 和 Start auto soccer。
真实跨网控制待实测。AI Agent 和 MCP 尚未提供。

## 选择平台

- macOS Apple Silicon 的 zip 保留构建时使用的签名，未公证。开发签名包含签名者的公开证书，仅供本地测试。解压后打开 MicroDuck Farm.app，请遵从系统的安全提示。
- Windows x64 的便携版请完整解压，保留相邻 DLL。安装版仅针对当前用户，需要 Microsoft Edge WebView2 Runtime。这两个跨平台构建均未签名，仍须在 Windows 验证启动和卸载。
- Farm-simulator.zip 是 Apple Silicon 上的 iOS 模拟器构建。解压后通过 Xcode 的模拟器安装 Farm.app。Farm-unsigned.zip 是未签名的设备版，不能直接上机。
- ARM64 Linux 目录含压缩和未压缩的同一 Bridge。原生端已内嵌这一构建。不要在普通电脑上安装服务。先查 HARDWARE.md。真实运动未验证且关闭，现场保护不能省略。
- Android 已验证 Rust 类型和 Kotlin 插件 JVM 接口，未构建 APK，仍需 Android SDK、NDK 和运行设备。

在本目录用 shasum -a 256 -c SHA256SUMS 或 sha256sum -c SHA256SUMS 核对文件。
本地校验值用于完整性复核，不能代替软件分发签名。RESULTS.md 是测试数据，acceptance.json 可供程序读取。
产品指南见 https://microduckfarm.dev/docs 。项目完整证据和源码在交付的代码仓库中。
"""
files = {}


def add(label, path, expected=None):
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if expected is not None:
        assert digest == expected, f"Unexpected artifact {label}"
    assert label not in files
    assert str(Path.home()).encode() not in data
    files[label] = data


add("macOS/MicroDuck-Farm-local.zip", root / "macos/MicroDuck-Farm-local.zip", native["mac"]["zip"])
for tag, key in (("simulator", "simulatorZip"), ("unsigned", "unsignedZip")):
    filename = f"Farm-{tag}.zip"
    add("iOS/" + filename, root / filename, native["ios"][key])
    sdk = root / ("iphonesimulator" if tag == "simulator" else "iphoneos")
    with zipfile.ZipFile(BytesIO(files["iOS/" + filename])) as ios:
        entries = [f for f in ios.namelist() if not f.endswith("/")]
        expected = [p.relative_to(sdk).as_posix() for p in (sdk / "Farm.app").rglob("*") if p.is_file()]
        assert sorted(entries) == sorted(expected)
        assert all(ios.read(f) == (sdk / f).read_bytes() for f in entries)
        assert (ios.getinfo("Farm.app/Farm").external_attr >> 16) & 0o100
for tag in ("setup.exe", "portable.zip"):
    filename = "MicroDuck-Farm-x64-" + tag
    path = root / "windows" / filename
    add("Windows/" + filename, path, win["packaged"][str(path)]["sha256"])
for line in (root / "SHA256SUMS").read_text().splitlines():
    checksum, path = line.split()
    assert path in {"duck-bridge-linux-arm64", "duck-bridge-linux-arm64.gz"}
    add("Linux-arm64/" + path, root / path, checksum)
assert hashlib.sha256(files["Linux-arm64/duck-bridge-linux-arm64"]).hexdigest() == native["linuxArm64"]["bridgeSha256"]
assert len(files) == 7
add("HARDWARE.md", Path("docs/HARDWARE.md"))
add("UPSTREAM.md", Path("docs/UPSTREAM.md"))
add("acceptance.json", evidence / "acceptance.json")
add("THIRD-PARTY-UI.txt", Path("public/notices.txt"))
add("THIRD-PARTY-NATIVE.txt", root / "THIRD-PARTY-NATIVE.txt")
add("native-inventory.json", evidence / "native-inventory.json")
add("RESULTS.md", Path("docs/RESULTS.md"))
for stage in ("local", "preview", "production"):
    for engine in ("chromium", "webkit"):
        filename = f"audio-{stage}-{engine}.json"
        add("evidence/" + filename, evidence / filename)
files["README.zh.md"] = summary.encode("utf-8")
manifest = "".join(hashlib.sha256(data).hexdigest() + "  " + fname + "\n" for fname, data in sorted(files.items()))
files["SHA256SUMS"] = manifest.encode("ascii")
with tempfile.NamedTemporaryFile(dir=root, suffix=".zip", delete=False) as tmp:
    temp = Path(tmp.name)
try:
    with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for label, data in sorted(files.items()):
            info = zipfile.ZipInfo(name + "/" + label, (2026, 12, 22, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if label.endswith("linux-arm64") else 0o100644) << 16
            z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(temp) as z:
        assert z.testzip() is None and len(z.infolist()) == len(files)
        for label, data in files.items():
            assert z.read(name + "/" + label) == data
    os.replace(temp, output)
finally:
    temp.unlink(missing_ok=True)
checksum = hashlib.sha256(output.read_bytes()).hexdigest()
output.with_suffix(".zip.sha256").write_text(checksum + "  " + output.name + "\n")
print(output, len(files), "verified files", checksum)
