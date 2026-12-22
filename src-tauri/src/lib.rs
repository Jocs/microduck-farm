mod discovery;
mod network;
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
    link: Mutex<Option<ssh::Session>>,
    hosts: Mutex<HashMap<Ipv4Addr, String>>,
}
type Result<T> = std::result::Result<T, String>;
const CHECK: &str = "Check the host identity again before signing in.";
const SIGN_IN: &str = "Sign in again to read the actual installation state.";
fn allow_local(_app: &AppHandle, _ask: bool) -> Result<()> {
    #[cfg(target_os = "android")]
    vault::call(_app, if _ask { "network" } else { "check" }, "", None).map_err(
        |_| "Local network permission required. Open app settings to allow nearby connections.",
    )?;
    Ok(())
}
#[tauri::command]
async fn discover(_app: AppHandle) -> Result<Vec<discovery::Nearby>> {
    allow_local(&_app, true)?;
    discovery::scan(&_app, None).await
}
#[tauri::command]
async fn check_host(
    app: AppHandle,
    state: State<'_, Maintenance>,
    address: String,
) -> Result<Value> {
    let (user, ip) = ssh::parse(&address)?;
    allow_local(&app, true)?;
    let old = vault::read(&app, &format!("host-{ip}"))?;
    let fingerprint = ssh::fingerprint(ip, 22).await?;
    let changed = old.as_ref().is_some_and(|s| s != &fingerprint);
    let mut hosts = state.hosts.lock().await;
    hosts.clear();
    hosts.insert(ip, fingerprint.clone());
    Ok(
        json!({"user":user,"ip":ip,"fingerprint":fingerprint,"changed":changed,"trusted":old.is_some()&&!changed}),
    )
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
    if !confirmed || state.hosts.lock().await.remove(&ip) != Some(fingerprint.clone()) {
        return Err(CHECK.into());
    }
    let host = format!("host-{ip}");
    if !replace && vault::read(&app, &host)?.is_some_and(|s| s != fingerprint) {
        return Err(CHECK.into());
    }
    let mut link = state.link.lock().await;
    if let Some(mut old) = link.take() {
        old.disconnect().await
    }
    let mut client = ssh::Session::login(ip, 22, user, secret, fingerprint.clone()).await?;
    vault::store(&app, &host, Some(&fingerprint))?;
    let result = client
        .run("probe", |event| {
            let _ = progress.send(event.into());
        })
        .await?;
    *link = Some(client);
    Ok(result)
}
#[tauri::command]
async fn end_maintenance(state: State<'_, Maintenance>) -> Result<()> {
    state.hosts.lock().await.clear();
    if let Some(mut session) = state.link.lock().await.take() {
        session.disconnect().await
    }
    Ok(())
}
#[tauri::command]
async fn maintain(
    app: AppHandle,
    state: State<'_, Maintenance>,
    op: String,
    confirmed: bool,
    progress: Channel<String>,
) -> Result<Value> {
    let mut link = state.link.lock().await;
    let client = link.as_mut().ok_or(SIGN_IN)?;
    if op != "probe" && !confirmed {
        return Err("Confirm this operation on site.".into());
    }
    let event = |e: &str| {
        let _ = progress.send(e.into());
    };
    let mut out = client.run(&op, event).await?;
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
        .save(&app, &key)?;
        return Ok(json!({"id":id}));
    }
    if !matches!(op.as_str(), "probe" | "uninstall") {
        event("health");
        let updated = client.run("probe", |_| {}).await?;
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
    #[cfg(target_os="ios")]
 let result=_app.run_on_main_thread(||{
  use objc2::{class,msg_send,runtime::AnyObject};
  use objc2_foundation::NSString;
  // UIKit's application settings URL. No user data or arbitrary URL is accepted.
  unsafe{
   let url:*mut AnyObject=msg_send![class!(NSURL),URLWithString:&*NSString::from_str("app-settings:")];
   let app:*mut AnyObject=msg_send![class!(UIApplication),sharedApplication];
   let opts:*mut AnyObject=msg_send![class!(NSDictionary),dictionary];
   let _:()=msg_send![app,openURL:url,options:opts,completionHandler:std::ptr::null_mut::<AnyObject>()];
  }
 }).is_ok();
    #[cfg(not(any(target_os = "ios", target_os = "macos", windows, target_os = "android")))]
    let result = false;
    if result {
        Ok(())
    } else {
        Err("Open system settings and allow Local Network access.".into())
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(Maintenance::default())
        .manage(network::Links::default());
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
    #[cfg(mobile)]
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
        export_diagnostics,
        network::service,
        network::forget,
        network::local_open,
        network::local_status,
        network::local_intent,
        network::local_close
    ])
    .run(tauri::generate_context!())
    .expect("MicroDuck Farm could not start");
}
