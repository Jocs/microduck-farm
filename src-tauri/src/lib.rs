mod discovery;
mod network;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod pilot;
mod ssh;
mod vault;

use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, net::Ipv4Addr};
#[cfg(not(target_os = "android"))]
use std::{fs::OpenOptions, io::Write, path::PathBuf};
use tauri::{AppHandle, Manager, State, ipc::Channel};
use tokio::sync::Mutex;
use vault::{Access, slot};
use zeroize::Zeroizing;

#[derive(Default)]
struct Maintenance {
    link: Mutex<Option<MaintenanceSession>>,
    hosts: Mutex<HashMap<Ipv4Addr, CheckedHost>>,
}
struct CheckedHost {
    fingerprint: String,
    enroll_for: Option<String>,
    trust: HostTrust,
}
#[derive(PartialEq)]
enum HostTrust {
    New,
    Recognized,
    Changed,
}
impl CheckedHost {
    fn new(fingerprint: String, saved: Option<&str>, enroll_for: Option<String>) -> Self {
        let trust = match saved {
            None => HostTrust::New,
            Some(old) if old == fingerprint => HostTrust::Recognized,
            Some(_) => HostTrust::Changed,
        };
        Self {
            fingerprint,
            enroll_for,
            trust,
        }
    }

    // This one-use native result controls replacement. SSH still checks the
    // actual peer's key during login before sending the password.
    fn confirm(&self, fingerprint: &str, confirmed: bool, replace: bool) -> Result<bool> {
        if !confirmed
            || self.fingerprint != fingerprint
            || (self.trust == HostTrust::Changed && !replace)
        {
            return Err(CHECK.into());
        }
        Ok(self.trust != HostTrust::Recognized)
    }
}
struct MaintenanceSession {
    client: ssh::Session,
    enroll_for: Option<String>,
    compatible: bool,
    enroll_op: Option<&'static str>,
}
type Result<T> = std::result::Result<T, String>;
const CHECK: &str = "Check the host identity again before signing in.";
const SIGN_IN: &str = "Sign in again to read the actual installation state.";
const CHECK_MAC: &str =
    "Preflight must confirm this Mac and a compatible device before enrollment.";
const CHECK_TARGET: &str = "Check the paired duck on authenticated LAN before enrollment.";
fn can_upgrade_enrolled(bridge: &Value) -> bool {
    matches!(
        bridge.as_str(),
        Some(
            "0.2.0"
                | "0.2.1"
                | "0.3.0"
                | "0.3.1"
                | "0.3.2"
                | "0.4.0"
                | "0.4.1"
                | "0.4.2"
                | "0.4.3"
                | "0.4.4"
                | "0.4.5"
        )
    )
}
fn enrollment_op(probe: &Value) -> Option<&'static str> {
    if probe["active"] != true || probe["target"] != "0.4.6" {
        return None;
    }
    if can_upgrade_enrolled(&probe["bridge"]) {
        Some("upgrade")
    } else {
        (probe["bridge"] == probe["target"]).then_some("repair")
    }
}
fn record_probe(result: &mut Value) -> bool {
    let compatible = cfg!(target_os = "macos") && result["pilotCompatible"] == true;
    result["macClient"] = json!(cfg!(target_os = "macos"));
    result["macPilotAvailable"] = json!(compatible);
    compatible
}
async fn enrollment_ip(app: &AppHandle, id: &str) -> Result<Ipv4Addr> {
    if !cfg!(target_os = "macos") || !vault::valid_id(id) {
        return Err(CHECK_TARGET.into());
    }
    app.state::<network::Links>()
        .enrollment_ip(id)
        .await
        .ok_or_else(|| CHECK_TARGET.into())
}
fn allow_local(_app: &AppHandle, _ask: bool) -> Result<()> {
    #[cfg(target_os = "android")]
    vault::call(_app, if _ask { "network" } else { "check" }, "", None).map_err(
        |_| "Local network permission required. Open app settings to allow nearby connections.",
    )?;
    Ok(())
}
#[tauri::command]
async fn discover(
    _app: AppHandle,
    links: State<'_, network::Links>,
    preferred: Option<String>,
) -> Result<Vec<discovery::Nearby>> {
    allow_local(&_app, true)?;
    let scanned = discovery::scan(&_app, None).await;
    let connected = match preferred {
        Some(id) => links.nearby(&id).await,
        None => None,
    };
    discovery::include_connected(scanned, connected)
}
#[tauri::command]
async fn check_host(
    app: AppHandle,
    state: State<'_, Maintenance>,
    address: String,
    enroll_for: Option<String>,
) -> Result<Value> {
    allow_local(&app, true)?;
    let (user, ip) = if let Some(id) = &enroll_for {
        let ip = enrollment_ip(&app, id).await?;
        ssh::parse(&format!("{address}@{ip}"))?
    } else {
        ssh::parse(&address)?
    };
    // Serialize the snapshot with any sign-in still committing its host key.
    let mut hosts = state.hosts.lock().await;
    hosts.clear();
    let old = vault::read(&app, &format!("host-{ip}"))?;
    let checked = CheckedHost::new(ssh::fingerprint(ip, 22).await?, old.as_deref(), enroll_for);
    let response = json!({
        "user": user, "ip": ip, "fingerprint": checked.fingerprint,
        "changed": checked.trust == HostTrust::Changed,
        "trusted": checked.trust == HostTrust::Recognized,
    });
    hosts.insert(ip, checked);
    Ok(response)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login {
    address: String,
    fingerprint: String,
    confirmed: bool,
    replace: bool,
    password: String,
}

#[tauri::command]
async fn sign_in(
    app: AppHandle,
    state: State<'_, Maintenance>,
    login: Login,
    progress: Channel<String>,
) -> Result<Value> {
    let Login {
        address,
        fingerprint,
        confirmed,
        replace,
        password,
    } = login;
    let secret = Zeroizing::new(password);
    let (user, ip) = ssh::parse(&address)?;
    let mut hosts = state.hosts.lock().await;
    let checked = hosts.remove(&ip).ok_or(CHECK)?;
    let save_host = checked.confirm(&fingerprint, confirmed, replace)?;
    if let Some(id) = &checked.enroll_for
        && enrollment_ip(&app, id).await? != ip
    {
        return Err(CHECK_TARGET.into());
    }
    let mut link = state.link.lock().await;
    if let Some(mut old) = link.take() {
        old.client.disconnect().await
    }
    let mut client = ssh::Session::login(ip, 22, user, secret, fingerprint).await?;
    if save_host {
        vault::store(&app, &format!("host-{ip}"), Some(&checked.fingerprint))?;
    }
    drop(hosts);
    let mut result = client
        .run("probe", |event| {
            let _ = progress.send(event.into());
        })
        .await?;
    let compatible = record_probe(&mut result);
    *link = Some(MaintenanceSession {
        client,
        enroll_for: checked.enroll_for,
        compatible,
        enroll_op: enrollment_op(&result),
    });
    Ok(result)
}
#[tauri::command]
async fn end_maintenance(state: State<'_, Maintenance>) -> Result<()> {
    state.hosts.lock().await.clear();
    if let Some(mut session) = state.link.lock().await.take() {
        session.client.disconnect().await
    }
    Ok(())
}
#[tauri::command]
async fn maintain(
    app: AppHandle,
    state: State<'_, Maintenance>,
    op: String,
    confirmed: bool,
    sudo_password: Option<String>,
    mac_pilot: Option<bool>,
    progress: Channel<String>,
) -> Result<Value> {
    let sudo_password = sudo_password.map(Zeroizing::new);
    if op == "probe" && sudo_password.is_some() {
        return Err("Preflight does not accept a sudo password.".into());
    }
    if op != "probe" && !confirmed {
        return Err("Confirm this operation on site.".into());
    }
    let mut link = state.link.lock().await;
    let session = link.as_mut().ok_or(SIGN_IN)?;
    let client = &mut session.client;
    if let Some(id) = &session.enroll_for
        && op != "probe"
        && (session.enroll_op != Some(op.as_str())
            || mac_pilot != Some(true)
            || enrollment_ip(&app, id).await? != client.ip)
    {
        return Err(CHECK_TARGET.into());
    }
    let event = |e: &str| {
        let _ = progress.send(e.into());
    };
    let operator = if mac_pilot == Some(true) {
        if !matches!(op.as_str(), "install" | "upgrade" | "repair") {
            return Err("Invalid Mac enrollment.".into());
        }
        if !session.compatible {
            return Err(CHECK_MAC.into());
        }
        #[cfg(not(target_os = "macos"))]
        return Err("Mac required.".into());
        #[cfg(target_os = "macos")]
        Some(pilot::enroll(&app)?)
    } else {
        None::<String>
    };
    let mut out = client
        .run_authorized(&op, sudo_password, operator.as_deref(), event)
        .await?;
    if op == "probe" {
        session.compatible = record_probe(&mut out);
        session.enroll_op = enrollment_op(&out);
    }
    if op == "bind" {
        let id = out["id"].as_str().ok_or(SIGN_IN)?.to_owned();
        let key = slot(false, &id)?;
        let root = out["root"]
            .as_str()
            .filter(|s| s.len() < 1500)
            .ok_or(SIGN_IN)?
            .to_owned();
        reqwest::Certificate::from_pem(root.as_bytes()).map_err(|_| SIGN_IN)?;
        let credential = match out["credential"].take() {
            Value::String(s) if s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()) => s,
            _ => return Err(SIGN_IN.into()),
        };
        Access {
            root,
            credential,
            ip: Some(client.ip),
        }
        .save(&app, &key)
        .await?;
        return Ok(json!({"id":id}));
    }
    if !matches!(op.as_str(), "probe" | "uninstall") {
        event("health");
        let mut updated = client.run("probe", |_| {}).await?;
        session.compatible = record_probe(&mut updated);
        session.enroll_op = enrollment_op(&updated);
        if updated["active"] != true {
            return Err("Service not active. Check health before retrying.".into());
        }
        out["status"] = updated
    }
    Ok(out)
}
#[tauri::command]
async fn export_diagnostics(app: AppHandle, data: String) -> Result<String> {
    if data.len() > 1024 * 1024 {
        return Err("Report is too large.".into());
    }
    let v: Value = serde_json::from_str(&data).map_err(|_| "Invalid report.")?;
    let short = v["duck"]
        .as_str()
        .filter(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Invalid report.")?;
    if v["format"] != 1 || !v["events"].is_array() {
        return Err("Invalid report.".into());
    }
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "Check clock.")?
        .as_millis();
    let name = format!("MicroDuck-{short}-{ms}.json");
    #[cfg(target_os = "android")]
    {
        vault::call(&app, "export", &name, Some(&data))?;
    }
    #[cfg(not(target_os = "android"))]
    {
        let dir: PathBuf = app
            .path()
            .document_dir()
            .map_err(|_| "Documents unavailable.")?;
        let path = dir.join(&name);
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(&path)
            .and_then(|mut f| f.write_all(data.as_bytes()))
            .map_err(|_| "Allow access to Documents or copy the report.")?;
    }
    Ok(name)
}
// The embedded app only needs fixed sections of the public guide. Do not expose
// a general URL or shell launcher to the WebView.
fn guide_url(section: &str) -> Result<String> {
    let fragment = match section {
        "" => "",
        "gamepad" => "#gamepad",
        "controls" => "#controls",
        "privacy" => "#privacy",
        _ => return Err("Unknown guide section.".into()),
    };
    Ok(format!("https://microduckfarm.dev/docs{fragment}"))
}

#[tauri::command]
async fn open_docs(_app: AppHandle, section: String) -> Result<()> {
    let url = guide_url(&section)?;
    #[cfg(target_os = "macos")]
    let opened = std::process::Command::new("/usr/bin/open")
        .arg(url)
        .status()
        .is_ok_and(|s| s.success());
    #[cfg(windows)]
    let opened = std::process::Command::new("explorer.exe")
        .arg(url)
        .spawn()
        .is_ok();
    #[cfg(target_os = "android")]
    let opened = vault::call(&_app, "docs", &url, None).is_ok();
    #[cfg(target_os = "ios")]
    let opened = open_ios_url(&_app, url);
    #[cfg(not(any(target_os = "ios", target_os = "macos", windows, target_os = "android")))]
    let opened = std::process::Command::new("xdg-open")
        .arg(url)
        .status()
        .is_ok_and(|s| s.success());
    if opened {
        Ok(())
    } else {
        Err("Could not open the guide.".into())
    }
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn ios_active(app: AppHandle) -> bool {
    // A WKWebView may miss the resume script when it was frozen by iOS.
    // Check UIKit on the main thread. An unavailable answer is never active.
    let (tx, rx) = tokio::sync::oneshot::channel();
    let _ = app.run_on_main_thread(move || {
        use objc2::{class, msg_send, runtime::AnyObject};
        unsafe {
            let app: *mut AnyObject = msg_send![class!(UIApplication), sharedApplication];
            let state: isize = msg_send![app, applicationState];
            let _ = tx.send(state == 0); // UIApplicationStateActive
        }
    });
    rx.await.unwrap_or(false)
}

#[cfg(target_os = "ios")]
fn open_ios_url(app: &AppHandle, target: String) -> bool {
    app.run_on_main_thread(move || {
        use objc2::{class, msg_send, runtime::AnyObject};
        use objc2_foundation::NSString;
        // Only an app-defined settings URL or a validated guide section.
        unsafe {
            let url: *mut AnyObject = msg_send![class!(NSURL), URLWithString:&*NSString::from_str(&target)];
            let app: *mut AnyObject = msg_send![class!(UIApplication), sharedApplication];
            let opts: *mut AnyObject = msg_send![class!(NSDictionary), dictionary];
            let _: () = msg_send![app, openURL:url, options:opts, completionHandler:std::ptr::null_mut::<AnyObject>()];
        }
    }).is_ok()
}

#[tauri::command]
async fn system_settings(_app: AppHandle) -> Result<()> {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork")
        .spawn()
        .is_ok();
    #[cfg(windows)]
    let result = std::process::Command::new("explorer.exe")
        .arg("ms-settings:network-status")
        .spawn()
        .is_ok();
    #[cfg(target_os = "android")]
    let result = vault::call(&_app, "settings", "", None).is_ok();
    #[cfg(target_os = "ios")]
    let result = open_ios_url(&_app, "app-settings:".into());
    #[cfg(not(any(target_os = "ios", target_os = "macos", windows, target_os = "android")))]
    let result = false;
    if result {
        Ok(())
    } else {
        Err("Open system settings and allow Local Network access.".into())
    }
}
// Keep the OS close/minimize/zoom buttons, resize handles and fullscreen support.
#[cfg(target_os = "macos")]
pub fn configure_mac_window(window: &mut tauri::utils::config::WindowConfig) {
    window.title_bar_style = tauri::TitleBarStyle::Overlay;
    window.hidden_title = true;
    window.traffic_light_position =
        Some(tauri::utils::config::LogicalPosition { x: 12.0, y: 12.0 });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let context = {
        let mut context = context;
        for window in &mut context.config_mut().app.windows {
            if window.label == "main" {
                configure_mac_window(window);
            }
        }
        context
    };
    let app = tauri::Builder::default()
        .manage(Maintenance::default())
        .manage(network::Links::default());
    // The mobile and desktop WebViews share a bundle. A narrow desktop
    // window must not enter the phone's orientation-driven controls.
    #[cfg(mobile)]
    let app = app.append_invoke_initialization_script("\nwindow.__FARM_MOBILE__ = true;\n");
    #[cfg(target_os = "ios")]
    let app = app
        .append_invoke_initialization_script("\nwindow.__FARM_IOS__ = true;\n")
        .setup(|app| {
            pilot::observe_ios(app.handle().clone());
            Ok(())
        });
    #[cfg(target_os = "macos")]
    let app = app
        .append_invoke_initialization_script("\nwindow.__FARM_MACOS__ = true;\n")
        .setup(|_| {
            pilot::observe();
            Ok(())
        });
    #[cfg(target_os = "android")]
    let app = app.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("farm-vault")
            .setup(|app, api| {
                app.manage(
                    api.register_android_plugin("dev.microduckfarm.app", "FarmVaultPlugin")?,
                );
                Ok(())
            })
            .build(),
    );
    // WKWebView and Android WebView can remain "visible" for a short trip to
    // the home screen. Forward the actual application lifecycle to the bundle.
    // These fixed events may revoke a lease, never grant or restore one.
    #[cfg(target_os = "android")]
    let app = app.on_window_event(|window, event| {
        let js = match event {
            tauri::WindowEvent::Suspended => "window.dispatchEvent(new Event('farm-suspend'))",
            tauri::WindowEvent::Resumed => "window.dispatchEvent(new Event('farm-resume'))",
            _ => return,
        };
        if let Some(webview) = window.get_webview_window(window.label())
            && webview.eval(js).is_err()
        {
            eprintln!("Farm lifecycle notification unavailable");
        }
    });
    app.invoke_handler(tauri::generate_handler![
        discover,
        check_host,
        sign_in,
        maintain,
        end_maintenance,
        system_settings,
        #[cfg(target_os = "ios")]
        ios_active,
        open_docs,
        export_diagnostics,
        vault::retry_storage,
        network::service,
        network::forget,
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        network::pairing_code,
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        network::pairing::find_devices,
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        network::pairing::pair_device,
        #[cfg(target_os = "ios")]
        network::pairing::phone_verify,
        network::local_open,
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        network::local_prepare_webpad,
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        network::local_cancel_webpad,
        #[cfg(target_os = "macos")]
        network::local_open_console,
        network::local_status,
        network::local_camera,
        network::local_authorize,
        network::local_lock,
        network::local_intent,
        network::local_close
    ])
    .run(context)
    .expect("MicroDuck Farm could not start");
}

#[cfg(test)]
mod enrollment_tests {
    use super::*;
    #[test]
    fn host_check_only_saves_new_or_explicitly_replaced_fingerprints() {
        for (saved, replace, expected) in [
            (None, false, Ok(true)),
            (Some("current"), false, Ok(false)),
            (Some("current"), true, Ok(false)),
            (Some("previous"), false, Err(CHECK.to_owned())),
            (Some("previous"), true, Ok(true)),
        ] {
            let checked = CheckedHost::new("current".into(), saved, None);
            assert_eq!(checked.confirm("current", true, replace), expected);
            assert!(checked.confirm("current", false, replace).is_err());
            assert!(checked.confirm("other", true, replace).is_err());
        }
    }
    #[test]
    fn guide_opener_only_accepts_known_sections() {
        assert_eq!(
            guide_url("privacy").unwrap(),
            "https://microduckfarm.dev/docs#privacy"
        );
        for bad in ["//other.example", "privacy?key=123", "/app", "file:///tmp"] {
            assert!(guide_url(bad).is_err());
        }
    }
    #[test]
    fn bound_maintenance_allows_only_the_probed_transition() {
        for (installed, target, active, expected) in [
            ("0.2.0", "0.4.6", true, Some("upgrade")),
            ("0.2.1", "0.4.6", true, Some("upgrade")),
            ("0.3.0", "0.4.6", true, Some("upgrade")),
            ("0.3.1", "0.4.6", true, Some("upgrade")),
            ("0.3.2", "0.4.6", true, Some("upgrade")),
            ("0.4.0", "0.4.6", true, Some("upgrade")),
            ("0.4.1", "0.4.6", true, Some("upgrade")),
            ("0.4.2", "0.4.6", true, Some("upgrade")),
            ("0.4.3", "0.4.6", true, Some("upgrade")),
            ("0.4.4", "0.4.6", true, Some("upgrade")),
            ("0.4.5", "0.4.6", true, Some("upgrade")),
            ("0.4.6", "0.4.6", true, Some("repair")),
            ("0.3.1", "0.4.6", false, None),
            ("0.3.1", "0.3.1", true, None),
            ("0.3.3", "0.4.6", true, None),
            ("0.2.1", "0.2.0", true, None),
            ("0.1.0", "0.4.6", true, None),
        ] {
            let probe = json!({"active":active,"target":target,"bridge":installed});
            assert_eq!(enrollment_op(&probe), expected);
        }
    }
}
