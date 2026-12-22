"""Apply Farm's network and storage policy to Tauri's generated Android project."""
from pathlib import Path
from shutil import copyfile
import sys
import xml.etree.ElementTree as ET

main = Path(sys.argv[1])
manifest = main / "AndroidManifest.xml"
uri = "http://schemas.android.com/apk/res/android"
ET.register_namespace("android", uri)
ET.register_namespace("tools", "http://schemas.android.com/tools")
ns = "{" + uri + "}"
doc = ET.parse(manifest)
root = doc.getroot()
app = root.find("application")
if app is None:
    raise SystemExit("An Android application manifest is required")
app.set(ns+"allowBackup","false")
app.set(ns+"usesCleartextTraffic","false")
existing = {p.get(ns+"name") for p in root.findall("uses-permission")}
for name in ("INTERNET","ACCESS_NETWORK_STATE","ACCESS_WIFI_STATE","CHANGE_WIFI_MULTICAST_STATE","ACCESS_LOCAL_NETWORK"):
    full = "android.permission."+name
    if full not in existing:
        root.insert(0,ET.Element("uses-permission",{ns+"name":full}))
ET.indent(doc)
doc.write(manifest, encoding="utf-8",xml_declaration=True)
package = main / "java/dev/microduckfarm/app"
package.mkdir(parents=True,exist_ok=True)
copyfile("src-tauri/android/FarmVaultPlugin.kt",package/"FarmVaultPlugin.kt")
