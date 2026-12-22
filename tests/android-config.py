"""Validate manifest merging against an isolated input and exercise repeated generation."""
import pathlib
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

prefix = "{http://schemas.android.com/apk/res/android}"
with tempfile.TemporaryDirectory() as root:
    main = pathlib.Path(root)
    path = main / "AndroidManifest.xml"
    path.write_text("""<manifest xmlns:android="http://schemas.android.com/apk/res/android">
        <uses-permission android:name="android.permission.INTERNET"/>
        <application android:allowBackup="true" android:usesCleartextTraffic="true">
            <activity android:name=".MainActivity" android:exported="true" />
        </application>
    </manifest>""")
    command = [sys.executable, "scripts/android-config.py", root]
    subprocess.run(command, check=True)
    once = path.read_bytes()
    subprocess.run(command, check=True)
    assert path.read_bytes() == once
    doc = ET.parse(path).getroot()
    app = doc.find("application")
    assert app is not None and app.get(prefix+"allowBackup") == "false"
    assert app.get(prefix+"usesCleartextTraffic") == "false"
    assert app.find("activity").get(prefix+"name") == ".MainActivity"
    permissions = [p.get(prefix+"name") for p in doc.findall("uses-permission")]
    required = {"INTERNET", "ACCESS_NETWORK_STATE", "ACCESS_WIFI_STATE",
                "CHANGE_WIFI_MULTICAST_STATE", "ACCESS_LOCAL_NETWORK"}
    assert len(permissions) == len(required)
    assert set(permissions) == {"android.permission."+name for name in required}
    key = "java/dev/microduckfarm/app/FarmVaultPlugin.kt"
    assert (main / key).read_bytes() == pathlib.Path("src-tauri/android/FarmVaultPlugin.kt").read_bytes()
    path.write_text("<manifest/>")
    failed = subprocess.run(command, capture_output=True)
    assert failed.returncode != 0 and b"application manifest" in failed.stderr
print("OK: idempotent manifest, permissions, backup/transport, activity, plugin path, invalid input")
