use crate::{
    discovery,
    ssh::local,
    vault::{Access, slot, valid_id},
};
use reqwest::{Certificate, Client, header::SET_COOKIE, redirect::Policy};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use tauri::{AppHandle, State};
use zeroize::Zeroizing;
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod pairing;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod webpad;

const CLOUD: &str = "https://microduckfarm.dev";
const OFFLINE: &str = "Unable to reach Farm. Check the connection and try again.";
const LOST: &str = "LAN authentication failed or the duck is unreachable.";
const INVALID: &str = "Invalid request.";
type Result<T> = std::result::Result<T, String>;
#[derive(Default)]
pub struct Links {
    active: Mutex<HashMap<String, Link>>,
    opening: Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>,
}
#[derive(Clone)]
struct Link {
    client: Client,
    ip: Ipv4Addr,
    port: u16,
    id: String,
    session: String,
    auth: std::sync::Arc<Zeroizing<String>>,
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    gate: std::sync::Arc<Mutex<crate::pilot::Gate>>,
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    webpad: Arc<webpad::Check>,
}
impl Link {
    fn new(ip: Ipv4Addr, port: u16, id: &str, access: &Access) -> Result<Self> {
        if !local(ip) || !valid_id(id) || access.root.is_empty() {
            return Err(LOST.into());
        }
        let cert = Certificate::from_pem(access.root.as_bytes()).map_err(|_| LOST)?;
        let host = format!("{id}.duck.local");
        let client = Client::builder()
            .no_proxy()
            .https_only(true)
            .tls_built_in_root_certs(false)
            .add_root_certificate(cert)
            .resolve(&host, SocketAddr::new(ip.into(), port))
            .connect_timeout(Duration::from_millis(720))
            .timeout(Duration::from_millis(1600))
            .redirect(Policy::none())
            .build()
            .map_err(|_| LOST)?;
        Ok(Link {
            client,
            ip,
            port,
            id: id.into(),
            session: String::new(),
            auth: std::sync::Arc::new(Zeroizing::new(access.credential.clone())),
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            gate: Default::default(),
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            webpad: Default::default(),
        })
    }
    async fn request(&self, path: &str, data: &Value) -> Result<Value> {
        self.submit(path, data, None).await
    }
    async fn submit(&self, path: &str, data: &Value, proof: Option<String>) -> Result<Value> {
        let mut request = self
            .client
            .post(format!(
                "https://{}.duck.local:{}/{path}",
                self.id, self.port
            ))
            .bearer_auth(self.auth.as_str())
            .header("X-Farm-Session", &self.session)
            .json(data);
        if let Some(proof) = proof {
            request = request
                .header("X-Farm-Approval", proof)
                .timeout(Duration::from_millis(3200));
        }
        let r = request.send().await.map_err(|_| LOST)?;
        if !r.status().is_success() {
            return Err(LOST.into());
        }
        bounded(r).await
    }
    async fn start(ip: Ipv4Addr, id: &str, access: &Access) -> Result<Self> {
        Self::start_port(ip, 47631, id, access).await
    }
    fn console_url(&self) -> String {
        format!("http://{}:8091/", self.ip)
    }
    fn open_reply(&self) -> Value {
        // Only the pinned peer selects the address. This never opens the
        // upstream webpad or sends it a session, credential or command.
        let mac = cfg!(target_os = "macos");
        json!({
            "available": true, "session": self.session, "onsiteMac": mac, "iosPilot":cfg!(target_os="ios"),
            "consoleUrl": mac.then(|| self.console_url())
        })
    }
    async fn close(self) {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let Ok(mut gate) = self.gate.lock() {
            gate.clear();
        }
        let _ = self.request("close", &json!({})).await;
    }
    async fn start_port(ip: Ipv4Addr, port: u16, id: &str, access: &Access) -> Result<Self> {
        let mut link = Self::new(ip, port, id, access)?;
        let data = link.request("open", &json!({})).await?;
        if data["id"] != id {
            return Err(LOST.into());
        }
        link.session = data["session"]
            .as_str()
            .filter(|s| s.len() == 24)
            .ok_or(LOST)?
            .into();
        Ok(link)
    }
}
impl Links {
    // Serialize discovery and credential updates per duck. A slow open must
    // never replace a subsequent connection or revive a forgotten profile.
    // Camera, status, control and close do not wait on this lock.
    fn open_lock(&self, id: &str) -> Result<Arc<tokio::sync::Mutex<()>>> {
        let mut opening = self.opening.lock().map_err(|_| LOST)?;
        opening.retain(|_, lock| lock.strong_count() > 0);
        let slot = opening.entry(id.to_owned()).or_default();
        if let Some(lock) = slot.upgrade() {
            return Ok(lock);
        }
        let lock = Arc::new(tokio::sync::Mutex::new(()));
        *slot = Arc::downgrade(&lock);
        Ok(lock)
    }
    fn for_session(&self, id: &str, session: &str) -> Result<Link> {
        let link = self.get(id)?;
        if link.session != session {
            return Err(LOST.into());
        }
        Ok(link)
    }
    fn lock_session(&self, id: &str, session: &str) -> Result<()> {
        let link = self.for_session(id, session)?;
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        link.gate.lock().map_err(|_| LOST)?.clear();
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        let _ = link;
        Ok(())
    }
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    fn current_gate<'a>(
        &self,
        link: &'a Link,
        revision: u64,
    ) -> Result<std::sync::MutexGuard<'a, crate::pilot::Gate>> {
        let current = self.for_session(&link.id, &link.session)?;
        if !local(link.ip) || link.ip != current.ip || !Arc::ptr_eq(&current.gate, &link.gate) {
            return Err(LOST.into());
        }
        let gate = link.gate.lock().map_err(|_| LOST)?;
        if gate.revision != revision {
            return Err(crate::pilot::DENIED.into());
        }
        Ok(gate)
    }
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    fn check_webpad_session(&self, link: &Link, revision: u64) -> Result<()> {
        if self.current_gate(link, revision)?.permit.is_some() {
            return Err(LOST.into());
        }
        Ok(())
    }
    fn get(&self, id: &str) -> Result<Link> {
        self.active
            .lock()
            .map_err(|_| LOST)?
            .get(id)
            .cloned()
            .ok_or(LOST.into())
    }
    pub async fn nearby(&self, id: &str) -> Option<discovery::Nearby> {
        let link = self.get(id).ok()?;
        let state = link.request("state", &json!({})).await.ok()?;
        if state["duck"]["id"] != id || self.get(id).ok()?.session != link.session {
            return None;
        }
        Some(discovery::Nearby {
            name: "Microduck".into(),
            ip: link.ip,
            id: link.id,
            authenticated: true,
        })
    }
    // Enrollment uses only the current paired manager's pinned LAN peer.
    // Discovery and WebRTC addresses cannot select the SSH target.
    pub async fn enrollment_ip(&self, id: &str) -> Option<Ipv4Addr> {
        let link = self.get(id).ok()?;
        let state = link.request("state", &json!({})).await.ok()?;
        let d = &state["duck"];
        (d["id"] == id
            && d["simulated"] == false
            && (d["pilot"]["enrolled"] == false
                || (crate::can_upgrade_enrolled(&d["bridge"]) && d["pilot"]["enrolled"] == true))
            && d["owner"] == ""
            && self.get(id).ok()?.session == link.session)
            .then_some(link.ip)
    }
    async fn drop_link(&self, id: &str, session: Option<&str>) {
        // A late close from a previous WebView connection must not tear down
        // a replacement between checking its session and removing the link.
        let link = self.active.lock().ok().and_then(|mut links| {
            if let Some(sid) = session
                && links.get(id)?.session != sid
            {
                return None;
            }
            links.remove(id)
        });
        if let Some(link) = link {
            link.close().await;
        }
    }
}
async fn bounded(mut response: reqwest::Response) -> Result<Value> {
    let mut bytes = Zeroizing::new(vec![]);
    while let Some(chunk) = response.chunk().await.map_err(|_| OFFLINE)? {
        if bytes.len() + chunk.len() > 128 * 1024 {
            return Err("Response too large.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Unexpected response.".into())
}
#[tauri::command]
pub async fn local_open(app: AppHandle, links: State<'_, Links>, id: String) -> Result<Value> {
    // This describes the client, even when the only available path is WebRTC.
    // A live pinned Link is still required for every local operation.

    let key = slot(false, &id)?;
    let _opening = links.open_lock(&id)?.lock_owned().await;
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let (key, mut access) = pairing::preferred(&app, &id, key).await?;
    let unavailable = json!({"available":false,"onsiteMac":cfg!(target_os = "macos"),"phonePaired":key.starts_with("phone-")});
    #[cfg(target_os = "ios")]
    {
        unsafe extern "C" {
            fn farm_cellular_path() -> bool;
        }
        // A cellular-only path cannot reach a nearby Bonjour host. Skip
        // both discovery passes and go straight to authenticated signaling.
        if unsafe { farm_cellular_path() } {
            return Ok(unavailable);
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    let mut access = Access::load(&app, &key).await?;
    if access.root.is_empty() || crate::allow_local(&app, false).is_err() {
        return Ok(unavailable);
    }
    let mut link = None;
    if let Some(ip) = access.ip {
        link = Link::start(ip, &id, &access).await.ok()
    }
    #[cfg(target_os = "ios")]
    if link.is_none()
        && let Ok(rows) = pairing::discover().await
    {
        for row in rows
            .into_iter()
            .filter(|r| r.id == id && r.root == access.root)
        {
            if let Ok(found) = Link::start(row.ip, &id, &access).await {
                access.ip = Some(row.ip);
                access.clone().refresh(&app, &key).await?;
                link = Some(found);
                break;
            }
        }
    }
    if link.is_none()
        && let Ok(hosts) = discovery::scan(&app, Some(id.clone())).await
        && let Some(host) = hosts.first()
        && let Ok(l) = Link::start(host.ip, &id, &access).await
    {
        if access.ip != Some(host.ip) {
            access.ip = Some(host.ip);
            if let Err(error) = access.refresh(&app, &key).await {
                l.close().await;
                return Err(error);
            }
        }
        link = Some(l)
    }
    let Some(link) = link else {
        return Ok(unavailable);
    };
    let response = link.open_reply();
    let prior = links.active.lock().map_err(|_| LOST)?.insert(id, link);
    if let Some(prior) = prior {
        prior.close().await;
    }
    Ok(response)
}
#[tauri::command]
pub async fn local_camera(
    links: State<'_, Links>,
    id: String,
    session: String,
    request: Value,
) -> Result<Value> {
    let link = links.for_session(&id, &session)?;
    if request["type"] != "camera" || request.to_string().len() > 52000 {
        return Err(INVALID.into());
    }
    link.request("camera", &request).await
}
#[tauri::command]
pub async fn local_status(links: State<'_, Links>, id: String, session: String) -> Result<Value> {
    let link = links.for_session(&id, &session)?;
    let mut packet = link.request("state", &json!({})).await?;
    links.for_session(&id, &session)?;
    #[cfg(target_os = "macos")]
    let quick = link
        .gate
        .lock()
        .map_err(|_| LOST)?
        .quick(&id, &link.session, &packet["duck"])
        .is_some();
    if let Some(d) = packet["duck"].as_object_mut() {
        if !cfg!(target_os = "macos")
            && !(cfg!(target_os = "ios") && d.get("pilot").is_some_and(|p| p["ios"] == true))
        {
            d.remove("pilot");
        } else if let Some(p) = d.get_mut("pilot").and_then(Value::as_object_mut) {
            p.remove("fingerprint");
            #[cfg(target_os = "macos")]
            p.insert("quickConfirm".into(), json!(quick));
        }
    }
    Ok(packet)
}

// An empty input mode on a freshly booted V377 is ambiguous. Allow only
// inspection of an otherwise idle pad. Never treat it as a drive mode or
// relax the independent approval and input checks.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn idle_webpad_status(d: &Value, id: &str, elapsed: Duration) -> bool {
    let pilot = &d["pilot"];
    let m = &d["motionReport"];
    let (Some(now), Some(sampled), Some(source_age)) = (
        d["now"].as_u64(),
        d["sampled"].as_u64(),
        m["sourceAgeMs"].as_f64(),
    ) else {
        return false;
    };
    now >= sampled
        && source_age >= 0.0
        && source_age + (now - sampled) as f64 + elapsed.as_secs_f64() * 1000.0 <= 1000.0
        && d["id"] == id
        && d["simulated"] == false
        && d["online"] == true
        && d["service"] == true
        && d["app"] == "1.0.377"
        && d["firmware"] == "65d6914-feetech-ft6-control.141"
        && d["phase"] == "control"
        && d["owner"] == ""
        && d["requester"] == ""
        && matches!(d["external"].as_str(), Some("" | "Unknown owner"))
        && d["imu"] == true
        && d["reportedJoints"] == 15
        && d["volts"]
            .as_f64()
            .is_some_and(|v| (7.0..=8.5).contains(&v))
        && d["hottest"].as_f64().is_some_and(|t| t < 60.0)
        && (!cfg!(target_os = "ios") || pilot["ios"] == true)
        && pilot["enrolled"] == true
        && pilot["input"] == ""
        && pilot["pending"] == ""
        && pilot["blocked"]
            == "Release other inputs and select walking mode in the original console."
        && m["input"] == ""
        && m["controlled"] == false
        && m["gamepad"] == false
        && m["active"] == "none"
        && m["homed"].is_boolean()
        && m["policyEnabled"] == false
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn check_webpad_link(
    window: &tauri::Window,
    links: &Links,
    link: &Link,
    revision: u64,
) -> Result<()> {
    #[cfg(target_os = "ios")]
    let focused = crate::pilot::foreground();
    #[cfg(target_os = "macos")]
    let focused = window.is_focused().unwrap_or(false);
    if window.label() != "main" || !focused {
        return Err(INVALID.into());
    }
    links.check_webpad_session(link, revision)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
async fn idle_webpad_link(
    window: &tauri::Window,
    links: &Links,
    id: &str,
    session: &str,
) -> Result<(Link, u64)> {
    let link = links.for_session(id, session)?;
    // A duck switch invalidates the gate even if its background link stays up.
    let revision = link.gate.lock().map_err(|_| LOST)?.revision;
    check_webpad_link(window, links, &link, revision)?;
    let started = std::time::Instant::now();
    let state = link.request("state", &json!({})).await?;
    check_webpad_link(window, links, &link, revision)?;
    if !idle_webpad_status(&state["duck"], id, started.elapsed()) {
        return Err("Check the original console and current feedback.".into());
    }
    Ok((link, revision))
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
#[tauri::command]
pub async fn local_prepare_webpad(
    window: tauri::Window,
    links: State<'_, Links>,
    id: String,
    session: String,
) -> Result<()> {
    webpad::prepare(&window, &links, &id, &session).await
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
#[tauri::command]
pub fn local_cancel_webpad(links: State<'_, Links>, id: String, session: String) -> Result<()> {
    links.for_session(&id, &session)?.webpad.cancel();
    Ok(())
}

// Explicit fallback only. Neither the WebView nor the status payload may
// choose the scheme, host, port or path passed to the system browser.
#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn local_open_console(
    window: tauri::Window,
    links: State<'_, Links>,
    id: String,
    session: String,
) -> Result<()> {
    let (link, _) = idle_webpad_link(&window, &links, &id, &session).await?;
    if std::process::Command::new("/usr/bin/open")
        .arg(link.console_url())
        .output()
        .is_ok_and(|result| result.status.success())
    {
        Ok(())
    } else {
        Err("Could not open the original web console.".into())
    }
}

#[tauri::command]
pub fn local_lock(links: State<'_, Links>, id: String, session: String) -> Result<()> {
    links.lock_session(&id, &session)
}
#[cfg(any(target_os = "macos", target_os = "ios"))]
#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalOptions {
    original_drive: bool,
    #[serde(default)]
    gamepad: bool,
    #[serde(default)]
    left_kick: bool,
    quick: bool,
}
#[cfg(any(target_os = "macos", target_os = "ios"))]
impl ApprovalOptions {
    fn scope_for(&self, duck: &Value) -> Option<crate::pilot::Scope> {
        use crate::pilot::Scope;
        let requested = Scope::from_flags(self.original_drive, self.gamepad, self.left_kick)?;
        (Scope::from_duck(duck)? == requested).then_some(requested)
    }
}
#[tauri::command]
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub async fn local_authorize(
    app: AppHandle,
    window: tauri::WebviewWindow,
    links: State<'_, Links>,
    id: String,
    session: String,
    generation: u64,
    options: Option<ApprovalOptions>,
) -> Result<()> {
    static PROMPT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _prompt = PROMPT.try_lock().map_err(|_| INVALID)?;
    let link = links.for_session(&id, &session)?;
    // Capture the revision before awaiting the Bridge. A switch or cancel
    // during that read must invalidate the request before any native prompt.
    let start_revision = link.gate.lock().map_err(|_| LOST)?.revision;
    let approved_window = || {
        #[cfg(target_os = "ios")]
        return window.label() == "main" && crate::pilot::foreground();
        #[cfg(target_os = "macos")]
        return window.label() == "main" && window.is_focused().unwrap_or(false);
    };
    if !approved_window() {
        return Err(INVALID.into());
    }
    let request = options.unwrap_or_default();
    let check = link.request("state", &json!({})).await?;
    let d = &check["duck"];
    const CHECK_FEEDBACK: &str = "Check the original console and current feedback.";
    if d["id"] != id
        || d["gen"] != generation
        || d["owner"] != ""
        || d["pilot"]["enrolled"] != true
        || d["pilot"]["blocked"] != ""
    {
        return Err(CHECK_FEEDBACK.into());
    }
    let scope = request.scope_for(d).ok_or(CHECK_FEEDBACK)?;
    #[cfg(target_os = "ios")]
    if d["pilot"]["ios"] != true
        || scope != crate::pilot::Scope::GamepadLeftKick
        || request.quick
        || !links
            .current_gate(&link, start_revision)?
            .take_owner_check()
    {
        return Err(INVALID.into());
    }
    if !approved_window() {
        return Err(crate::pilot::DENIED.into());
    }
    let (revision, recent) = {
        let mut gate = links.current_gate(&link, start_revision)?;
        let recent = if request.quick {
            Some(gate.quick(&id, &session, d).ok_or(crate::pilot::DENIED)?)
        } else {
            gate.clear();
            None
        };
        gate.permit = None;
        (gate.revision, recent)
    };
    let permit = crate::pilot::Permit::request(
        &app,
        &id,
        session.clone(),
        generation,
        d["pilot"]["fingerprint"].as_str().ok_or(INVALID)?,
        scope,
        recent,
    )
    .await?;
    // A successful system prompt can relinquish key-window focus one event
    // loop turn after it returns. Never grant a pending claim in the background.
    for _ in 0..15 {
        if approved_window() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    if !approved_window() {
        return Err(crate::pilot::DENIED.into());
    }
    links.current_gate(&link, revision)?.permit = Some(permit);
    let pending = std::sync::Arc::downgrade(&link.gate);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        if let Some(gate) = pending.upgrade()
            && let Ok(mut stored) = gate.lock()
        {
            stored.expire();
        }
    });
    Ok(())
}
#[tauri::command]
#[cfg(not(any(target_os = "macos", target_os = "ios")))]
pub async fn local_authorize() -> Result<()> {
    Err("Mac required.".into())
}
#[tauri::command]
pub async fn local_close(links: State<'_, Links>, id: String, session: String) -> Result<()> {
    links.drop_link(&id, Some(&session)).await;
    Ok(())
}
#[tauri::command]
pub async fn local_intent(links: State<'_, Links>, id: String, command: Value) -> Result<Value> {
    let link = links.get(&id)?;
    if command["duck"] != id
        || command["session"] != link.session
        || command.to_string().len() > 3072
    {
        return Err(INVALID.into());
    }
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if command["op"] == "claim" {
        let payload = serde_json::to_vec(&command).map_err(|_| INVALID)?;
        let (proof, verified, revision) = link.gate.lock().map_err(|_| LOST)?.sign_claim(
            &link.session,
            command["gen"].as_u64().ok_or(INVALID)?,
            &payload,
        )?;
        #[cfg(target_os = "ios")]
        let _ = (verified, revision);
        let result = link.submit("intent", &command, Some(proof)).await?;
        #[cfg(target_os = "macos")]
        if result["receipt"]["stage"] == "executed" {
            let mut gate = link.gate.lock().map_err(|_| LOST)?;
            if gate.revision == revision {
                let until = verified.until;
                gate.recent = Some(verified);
                let pending = std::sync::Arc::downgrade(&link.gate);
                tokio::spawn(async move {
                    tokio::time::sleep_until(until.into()).await;
                    if let Some(gate) = pending.upgrade()
                        && let Ok(mut stored) = gate.lock()
                    {
                        stored.expire();
                    }
                });
            }
        }
        return Ok(result);
    }
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    link.gate
        .lock()
        .map_err(|_| LOST)?
        .check_input(command["op"].as_str().ok_or(INVALID)?)?;
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    if command["op"] == "claim" {
        return Err(INVALID.into());
    }
    link.request("intent", &command).await
}
#[tauri::command]
pub async fn forget(app: AppHandle, links: State<'_, Links>, id: String, demo: bool) -> Result<()> {
    let key = slot(demo, &id)?;
    if demo {
        return Access::delete(&app, &key).await;
    }
    let _opening = links.open_lock(&id)?.lock_owned().await;
    links.drop_link(&id, None).await;
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    Access::delete(&app, &format!("phone-{id}")).await?;
    Access::delete(&app, &key).await
}
fn route(path: &str, demo: bool) -> Result<Option<(&str, &str)>> {
    if demo && matches!(path, "claim" | "peek" | "register") {
        return Ok(None);
    }
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() == 3
        && parts[0] == "d"
        && valid_id(parts[1])
        && (matches!(
            parts[2],
            "status" | "revoke" | "terminals" | "socket-ticket" | "remove" | "turn"
        ) || demo && matches!(parts[2], "issue" | "confirm" | "deny" | "wipe"))
    {
        return Ok(Some((parts[1], parts[2])));
    }
    Err(INVALID.into())
}
// If secure storage refuses a brand new demo grant, the local simulator
// remains the owner. Only roll back the just-created, still unshared room.
fn created_sandbox(
    demo: bool,
    path: &str,
    status: reqwest::StatusCode,
    requested: Option<&str>,
    returned: &str,
) -> bool {
    demo && path == "register"
        && status == reqwest::StatusCode::CREATED
        && valid_id(returned)
        && requested == Some(returned)
}

#[tauri::command]
pub async fn service(
    app: AppHandle,
    path: String,
    data: HashMap<String, String>,
    demo: bool,
) -> Result<Value> {
    let scope = route(&path, demo)?;
    let prefix = if demo { "demo/v1" } else { "v1" };
    let client = Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(10))
        .redirect(Policy::none())
        .build()
        .map_err(|_| OFFLINE)?;
    let mut req = client
        .post(format!("{CLOUD}/api/{prefix}/{path}"))
        .header("X-Farm-Native", "1")
        .json(&data);
    let mut access = None;
    if let Some((id, _op)) = scope {
        let key = slot(demo, id)?;
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        let (key, auth) = if !demo && matches!(_op, "turn" | "socket-ticket" | "status") {
            pairing::preferred(&app, id, key).await?
        } else {
            let auth = Access::load(&app, &key).await?;
            (key, auth)
        };
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        let auth = Access::load(&app, &key).await?;
        if key.starts_with("phone-") {
            use sha2::{Digest, Sha256};
            let token = Zeroizing::new(hex::encode(
                Sha256::new()
                    .chain_update(b"farm/ios/signaling/v1:")
                    .chain_update(auth.credential.as_bytes())
                    .finalize(),
            ));
            req = req.bearer_auth(token.as_str());
        } else {
            req = req.bearer_auth(&auth.credential);
            access = Some(auth)
        }
    }
    let res = req.send().await.map_err(|_| OFFLINE)?;
    let status = res.status();
    let secret = res
        .headers()
        .get(SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|c| c.strip_prefix("__Secure-farm="))
        .and_then(|s| s.split(';').next())
        .filter(|v| v.len() == 64 && v.bytes().all(|c| c.is_ascii_hexdigit()))
        .map(|s| Zeroizing::new(s.to_string()));
    let mut out = bounded(res).await?;
    if !status.is_success() {
        return Err(out["error"]
            .as_str()
            .unwrap_or(OFFLINE)
            .chars()
            .take(145)
            .collect());
    }
    if matches!(path.as_str(), "register" | "claim") {
        let id = out["id"].as_str().ok_or(INVALID)?;
        let key = slot(demo, id)?;
        let secret = secret.ok_or("Credential exchange failed.")?;
        let grant = Access {
            credential: secret.as_str().into(),
            root: String::new(),
            ip: None,
        };
        if let Err(error) = grant.save(&app, &key).await {
            if created_sandbox(demo, &path, status, data.get("id").map(String::as_str), id) {
                // Use the transient response only, never retry a denied Keychain
                // request. An unreachable temporary room expires on the server.
                let _ = client
                    .post(format!("{CLOUD}/api/demo/v1/d/{id}/wipe"))
                    .header("X-Farm-Native", "1")
                    .bearer_auth(secret.as_str())
                    .json(&json!({}))
                    .send()
                    .await;
            }
            return Err(error);
        }
    }
    if let Some((id, op)) = scope {
        let key = slot(demo, id)?;
        if matches!(op, "wipe" | "remove") {
            Access::delete(&app, &key).await?
        }
        if op == "status"
            && !demo
            && let (Some(root), Some(mut auth)) = (
                out.get_mut("root")
                    .map(Value::take)
                    .and_then(|v| v.as_str().map(String::from)),
                access,
            )
            && auth.root.is_empty()
            && !root.is_empty()
            && root.len() < 1500
        {
            Certificate::from_pem(root.as_bytes()).map_err(|_| LOST)?;
            auth.root = root;
            auth.refresh(&app, &key).await?
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn approval_options_must_match_all_bridge_capabilities() {
        use crate::pilot::Scope;
        for (flags, scope) in [
            (json!({"originalDrive":false}), Scope::Legacy),
            (json!({"originalDrive":true}), Scope::Original),
            (json!({"originalDrive":true,"gamepad":true}), Scope::Gamepad),
            (
                json!({"originalDrive":true,"gamepad":true,"leftKick":true}),
                Scope::GamepadLeftKick,
            ),
        ] {
            let mut options = flags.clone();
            options["quick"] = json!(false);
            let request: ApprovalOptions = serde_json::from_value(options).unwrap();
            let mut duck = json!({"pilot":flags});
            assert!(request.scope_for(&duck) == Some(scope));
            duck["pilot"]["leftKick"] = json!(!request.left_kick);
            assert!(request.scope_for(&duck).is_none());
            duck["pilot"]["leftKick"] = json!("true");
            assert!(request.scope_for(&duck).is_none());
        }
        let inconsistent =
            json!({"originalDrive":true,"gamepad":false,"leftKick":true,"quick":true});
        let request: ApprovalOptions = serde_json::from_value(inconsistent.clone()).unwrap();
        assert!(request.scope_for(&json!({"pilot":inconsistent})).is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn webpad_requires_fresh_idle_v377_with_only_the_input_mode_missing() {
        let id = "0123456789abcdef0123456789abcdef";
        let mut d = json!({
            "id": id, "online": true, "service": true, "simulated": false,
            "app": "1.0.377", "firmware": "65d6914-feetech-ft6-control.141",
            "phase": "control", "owner": "", "requester": "", "external": "Unknown owner",
            "now": 2000, "sampled": 1800, "imu": true, "reportedJoints": 15,
            "volts": 7.4, "hottest": 41,
            "motionReport": {"input": "", "controlled": false, "gamepad": false,
                "active": "none", "sourceAgeMs": 700, "homed": false, "policyEnabled": false},
            "pilot": {"enrolled": true, "pending": "", "input": "",
                "blocked": "Release other inputs and select walking mode in the original console."}
        });
        for version in [
            "0.2.0", "0.2.1", "0.3.0", "0.3.1", "0.3.2", "0.4.0", "0.4.1", "0.4.2", "0.4.3",
            "0.4.4", "0.4.5", "0.4.6",
        ] {
            d["bridge"] = json!(version);
            assert!(idle_webpad_status(&d, id, Duration::from_millis(100)));
        }
        assert!(!idle_webpad_status(&d, id, Duration::from_millis(101)));
        assert!(!idle_webpad_status(&d, "other", Duration::ZERO));
        for (path, value) in [
            ("/owner", json!("occupied")),
            ("/external", json!("Original console")),
            ("/simulated", json!(true)),
            ("/service", json!(false)),
            ("/phase", json!("maintenance")),
            ("/firmware", json!("control.141")),
            ("/sampled", json!(2001)),
            ("/imu", json!(null)),
            ("/reportedJoints", json!(14)),
            ("/volts", json!(6.9)),
            ("/volts", json!(8.6)),
            ("/hottest", json!(60)),
            ("/pilot/enrolled", json!(false)),
            ("/pilot/blocked", json!("")),
            ("/pilot/input", json!("drive")),
            ("/pilot/pending", json!("home")),
            ("/motionReport/input", json!("head")),
            ("/motionReport/input", json!(null)),
            ("/motionReport/controlled", json!(true)),
            ("/motionReport/gamepad", json!(true)),
            ("/motionReport/active", json!("explore")),
            ("/motionReport/policyEnabled", json!(true)),
            ("/motionReport/sourceAgeMs", json!(-1)),
            ("/motionReport", json!(null)),
        ] {
            let mut blocked = d.clone();
            *blocked.pointer_mut(path).unwrap() = value;
            assert!(!idle_webpad_status(&blocked, id, Duration::ZERO), "{path}");
        }
    }

    #[cfg(target_os = "macos")]
    fn mac_link_fixture() -> Link {
        Link {
            client: Client::builder().no_proxy().build().unwrap(),
            ip: [192, 168, 1, 12].into(),
            port: 47631,
            id: "0123456789abcdef0123456789abcdef".into(),
            session: "local session".into(),
            auth: Default::default(),
            gate: Default::default(),
            webpad: Default::default(),
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn cancelled_preflight_and_late_prompt_cannot_restore_a_permit() {
        use crate::pilot::{Permit, Scope};
        let link = mac_link_fixture();
        let links = Links::default();
        let store = |l: Link| {
            links.active.lock().unwrap().insert(l.id.clone(), l);
        };
        store(link.clone());
        // Switch while the preflight read is outstanding.
        let start = link.gate.lock().unwrap().revision;
        links.lock_session(&link.id, &link.session).unwrap();
        assert!(links.current_gate(&link, start).is_err());
        // Cancel after a prompt has started or its answer has just arrived.
        let approval = link.gate.lock().unwrap().revision;
        let permit = Permit::fixture(
            ed25519_dalek::SigningKey::from_bytes(&[5; 32]),
            &link.id,
            link.session.clone(),
            7,
            Scope::GamepadLeftKick,
        );
        links.current_gate(&link, approval).unwrap().permit = Some(permit);
        links.lock_session(&link.id, &link.session).unwrap();
        assert!(link.gate.lock().unwrap().permit.is_none());
        assert!(links.current_gate(&link, approval).is_err());
        // A late cancellation for the old session must not lock its replacement.
        let replacement = Link {
            session: "new session".into(),
            ..mac_link_fixture()
        };
        store(replacement.clone());
        assert!(links.lock_session(&link.id, &link.session).is_err());
        assert!(links.current_gate(&replacement, 0).is_ok());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn webpad_target_cannot_follow_a_replaced_or_locked_link() {
        let link = mac_link_fixture();
        let links = Links::default();
        let store = |l: Link| {
            links.active.lock().unwrap().insert(l.id.clone(), l);
        };
        assert_eq!(link.console_url(), "http://192.168.1.12:8091/");
        store(link.clone());
        links.check_webpad_session(&link, 0).unwrap();
        link.gate.lock().unwrap().clear();
        assert!(links.check_webpad_session(&link, 0).is_err());
        links.check_webpad_session(&link, 1).unwrap();
        let mut replacement = link.clone();
        replacement.session = "new session".into();
        store(replacement);
        assert!(links.check_webpad_session(&link, 1).is_err());
        store(Link {
            gate: Default::default(),
            ..link.clone()
        });
        assert!(links.check_webpad_session(&link, 1).is_err());
        let remote = Link {
            ip: [203, 0, 113, 7].into(),
            ..link
        };
        store(remote.clone());
        assert!(links.check_webpad_session(&remote, 1).is_err());
    }

    #[tokio::test]
    async fn opening_one_duck_only_serializes_its_own_retries() {
        let links = Links::default();
        let first = links.open_lock("one").unwrap().lock_owned().await;
        let retry = links.open_lock("one").unwrap();
        assert!(retry.try_lock().is_err());
        assert!(links.open_lock("two").unwrap().try_lock().is_ok());
        drop(first);
        assert!(retry.try_lock().is_ok());
    }
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn mac_approval_is_scoped_to_the_signed_lan_claim() {
        use crate::pilot::{Permit, Scope};
        use ed25519_dalek::SigningKey;
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};
        let mut child = Command::new("../artifacts/lan-fixture")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut seed = [0u8; 32];
        getrandom::fill(&mut seed).unwrap();
        let signer = SigningKey::from_bytes(&seed);
        getrandom::fill(&mut seed).unwrap();
        let credential = hex::encode(seed);
        writeln!(
            child.stdin.as_mut().unwrap(),
            "{}:{}",
            credential,
            hex::encode(signer.verifying_key().as_bytes())
        )
        .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let data: Value = serde_json::from_str(&line).unwrap();
        let id = data["id"].as_str().unwrap();
        let access = Access {
            credential,
            root: data["root"].as_str().unwrap().into(),
            ip: None,
        };
        let link = Link::start_port(
            Ipv4Addr::LOCALHOST,
            data["port"].as_u64().unwrap() as u16,
            id,
            &access,
        )
        .await
        .unwrap();
        let state = link.request("state", &json!({})).await.unwrap();
        let opened = link.open_reply();
        assert_eq!(opened["consoleUrl"], "http://127.0.0.1:8091/");
        assert_eq!(opened["session"], link.session);
        let paired = Links::default();
        paired
            .active
            .lock()
            .unwrap()
            .insert(id.into(), link.clone());
        assert!(paired.enrollment_ip(id).await.is_none());
        let generation = state["duck"]["gen"].as_u64().unwrap();
        let permit = || {
            Permit::fixture(
                signer.clone(),
                id,
                link.session.clone(),
                generation,
                Scope::Legacy,
            )
        };
        let make = |seq| {
            json!({"v":1,"op":"claim","seq":seq,"id":format!("test-{seq}"),"gen":generation,
            "at":state["duck"]["now"],"ttl":950,"duck":id,"session":link.session,"data":{"confirm":true}})
        };
        let bytes = |seq| serde_json::to_vec(&make(seq)).unwrap();
        assert!(permit().sign("other", generation, &bytes(1)).is_err());
        assert!(
            permit()
                .sign(&link.session, generation + 1, &bytes(1))
                .is_err()
        );
        let proof = permit().sign(&link.session, generation, &bytes(1)).unwrap();
        let r = link.submit("intent", &make(2), Some(proof)).await.unwrap();
        assert_eq!(r["receipt"]["stage"], "rejected");
        let proof = permit().sign(&link.session, generation, &bytes(3)).unwrap();
        let r = link.submit("intent", &make(3), Some(proof)).await.unwrap();
        assert_eq!(r["receipt"]["stage"], "executed");
        let s = link.request("state", &json!({})).await.unwrap();
        assert_eq!(s["duck"]["owner"], link.session);
        assert_eq!(s["duck"]["pilot"]["originalDrive"], false);
        let mut release = make(4);
        release["op"] = json!("release");
        release["data"] = json!({});
        release["gen"] = s["duck"]["gen"].clone();
        let result = link.request("intent", &release).await.unwrap();
        assert_eq!(result["receipt"]["stage"], "executed");
        let latest = link.request("state", &json!({})).await.unwrap();
        let generation = latest["duck"]["gen"].as_u64().unwrap();
        let mut original = make(5);
        original["gen"] = json!(generation);
        original["data"]["value"] = json!("kissqy-v377");
        let p = Permit::fixture(
            signer.clone(),
            id,
            link.session.clone(),
            generation,
            Scope::Original,
        );
        let proof = p
            .sign(
                &link.session,
                generation,
                &serde_json::to_vec(&original).unwrap(),
            )
            .unwrap();
        #[cfg(target_os = "ios")]
        let _ = (verified, revision);
        let result = link.submit("intent", &original, Some(proof)).await.unwrap();
        assert_eq!(result["receipt"]["stage"], "executed");
        let s = link.request("state", &json!({})).await.unwrap();
        assert_eq!(s["duck"]["pilot"]["originalDrive"], true);
        assert_eq!(s["duck"]["pilot"]["leftKick"], false);
        release["seq"] = json!(6);
        release["id"] = json!("test-6");
        release["gen"] = s["duck"]["gen"].clone();
        let result = link.request("intent", &release).await.unwrap();
        assert_eq!(result["receipt"]["stage"], "executed");
        let latest = link.request("state", &json!({})).await.unwrap();
        let generation = latest["duck"]["gen"].as_u64().unwrap();
        let scope = Scope::from_duck(&latest["duck"]).unwrap();
        assert!(scope == Scope::GamepadLeftKick);
        let mut pad = make(7);
        pad["gen"] = json!(generation);
        pad["data"]["value"] = json!("gamepad-v377-lb");
        let proof = Permit::fixture(signer, id, link.session.clone(), generation, scope)
            .sign(
                &link.session,
                generation,
                &serde_json::to_vec(&pad).unwrap(),
            )
            .unwrap();
        #[cfg(target_os = "ios")]
        let _ = (verified, revision);
        let result = link.submit("intent", &pad, Some(proof)).await.unwrap();
        assert_eq!(result["receipt"]["stage"], "executed");
        let s = link.request("state", &json!({})).await.unwrap();
        assert_eq!(s["duck"]["pilot"]["leftKick"], true);
        link.request("close", &json!({})).await.unwrap();
        child.stdin.take();
        assert!(child.wait().unwrap().success());
    }
    #[test]
    fn failed_save_can_only_undo_the_matching_new_demo_registration() {
        use reqwest::StatusCode;
        let id = "0123456789abcdef0123456789abcdef";
        let new = StatusCode::CREATED;
        assert!(created_sandbox(true, "register", new, Some(id), id));
        assert!(!created_sandbox(false, "register", new, Some(id), id));
        assert!(!created_sandbox(true, "claim", new, Some(id), id));
        assert!(!created_sandbox(
            true,
            "register",
            StatusCode::OK,
            Some(id),
            id
        ));
        assert!(!created_sandbox(true, "register", new, Some("other"), id));
        assert!(!created_sandbox(true, "register", new, Some(".."), ".."));
    }
    #[test]
    fn no_proxy_or_maintenance_via_service() {
        let id = "0123456789abcdef0123456789abcdef";
        for bad in ["../", "https://invalid", "register", "d/a/issue", "d/a/ws"] {
            assert!(route(bad, false).is_err())
        }
        for op in [
            "unregister",
            "leases",
            "wipe",
            "ws",
            "../status",
            "issue?guest=yes",
        ] {
            assert!(route(&format!("d/{id}/{op}"), false).is_err())
        }
        for path in [
            "peek".into(),
            "claim".into(),
            format!("d/{id}/issue"),
            format!("d/{id}/confirm"),
            format!("d/{id}/deny"),
        ] {
            assert!(route(&path, false).is_err());
            assert!(route(&path, true).is_ok());
        }
        for op in [
            "status",
            "terminals",
            "revoke",
            "socket-ticket",
            "turn",
            "remove",
        ] {
            assert!(route(&format!("d/{id}/{op}"), false).is_ok());
        }
        assert_ne!(slot(false, id).unwrap(), slot(true, id).unwrap());
    }
    #[tokio::test]
    async fn offline_tls_reconnect_checks_root_name_session_and_grant() {
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};
        let mut child = Command::new("../artifacts/lan-fixture")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("build the loopback fixture with scripts/peers.sh");
        let mut secret = [0u8; 32];
        getrandom::fill(&mut secret).unwrap();
        let mut access = Access {
            credential: hex::encode(secret),
            root: String::new(),
            ip: Some(Ipv4Addr::LOCALHOST),
        };
        writeln!(child.stdin.as_mut().unwrap(), "{}", access.credential).unwrap();
        let mut row = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut row)
            .unwrap();
        let data: Value = serde_json::from_str(&row).unwrap();
        let id = data["id"].as_str().unwrap();
        let port = data["port"].as_u64().unwrap() as u16;
        let ip = Ipv4Addr::LOCALHOST;
        access.root = data["other"].as_str().unwrap().into();
        assert!(Link::start_port(ip, port, id, &access).await.is_err());
        access.root = data["root"].as_str().unwrap().into();
        let wrong = Access {
            root: access.root.clone(),
            credential: "0".repeat(64),
            ip: Some(ip),
        };
        assert!(Link::start_port(ip, port, id, &wrong).await.is_err());
        assert!(
            Link::start_port(ip, port, &"0".repeat(32), &access)
                .await
                .is_err()
        );
        let first = Link::start_port(ip, port, id, &access).await.unwrap();
        let links = Links::default();
        links
            .active
            .lock()
            .unwrap()
            .insert(id.into(), first.clone());
        assert!(links.nearby(&"0".repeat(32)).await.is_none());
        assert!(links.enrollment_ip(&"0".repeat(32)).await.is_none());
        assert_eq!(links.enrollment_ip(id).await, Some(ip));
        let connected = links.nearby(id).await.unwrap();
        assert_eq!(connected.ip, ip);
        assert!(connected.authenticated);
        assert_eq!(connected.id, id);
        let fallback =
            discovery::include_connected(Err("no multicast".into()), Some(connected.clone()))
                .unwrap();
        assert_eq!(fallback.len(), 1);
        assert!(discovery::include_connected(Err("no multicast".into()), None).is_err());
        let mut duplicate = connected.clone();
        duplicate.authenticated = false;
        let merged = discovery::include_connected(Ok(vec![duplicate]), Some(connected)).unwrap();
        assert_eq!(merged.len(), 1);
        assert!(merged[0].authenticated);
        let packet = first.request("state", &json!({})).await.unwrap();
        assert_eq!(packet["duck"]["id"], id);
        assert_eq!(packet["duck"]["simulated"], false);
        assert_eq!(packet["duck"]["joints"].as_array().unwrap().len(), 15);
        assert!(packet["duck"]["joints"][0]["actual"].is_null());
        assert_eq!(packet["duck"]["ready"], false);
        assert!(!packet.to_string().contains(&access.credential));
        first.request("close", &json!({})).await.unwrap();
        assert!(links.nearby(id).await.is_none());
        assert!(links.enrollment_ip(id).await.is_none());
        assert!(first.request("state", &json!({})).await.is_err());
        let second = Link::start_port(ip, port, id, &access).await.unwrap();
        assert_ne!(first.session, second.session);
        links
            .active
            .lock()
            .unwrap()
            .insert(id.into(), second.clone());
        links.drop_link(id, Some(&first.session)).await;
        assert!(links.for_session(id, &first.session).is_err());
        assert!(links.for_session(id, &second.session).is_ok());
        assert_eq!(
            second.request("state", &json!({})).await.unwrap()["duck"]["owner"],
            ""
        );
        links.drop_link(id, Some(&second.session)).await;
        assert!(links.get(id).is_err());
        assert!(second.request("state", &json!({})).await.is_err());
        child.stdin.take();
        assert!(child.wait().unwrap().success());
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
#[tauri::command]
pub async fn pairing_code(
    links: State<'_, Links>,
    id: String,
    session: String,
    revoke: Option<String>,
    legacy: bool,
) -> Result<Value> {
    let link = links.for_session(&id, &session)?;
    let path = match (legacy, revoke.as_deref()) {
        (true, Some("ios")) => "revoke-ios",
        (true, None) => "issue-ios",
        (false, None) => "issue-device",
        (false, Some(v)) if v.len() == 12 && v.bytes().all(|x| x.is_ascii_hexdigit()) => {
            "revoke-device"
        }
        _ => return Err(INVALID.into()),
    };
    let result = link.request(path, &json!({"id":revoke})).await?;
    links.for_session(&id, &session)?;
    Ok(result)
}
