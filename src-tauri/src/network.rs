use crate::{
    discovery,
    ssh::local,
    vault::{Access, slot, store, valid_id},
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
    #[cfg(target_os = "macos")]
    gate: std::sync::Arc<Mutex<crate::pilot::Gate>>,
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
            #[cfg(target_os = "macos")]
            gate: Default::default(),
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
    fn open_reply(&self) -> Value {
        // Only the pinned peer selects the address. This never opens the
        // upstream webpad or sends it a session, credential or command.
        let mac = cfg!(target_os = "macos");
        json!({
            "available": true, "session": self.session, "onsiteMac": mac,
            "consoleUrl": mac.then(|| format!("http://{}:8091/", self.ip))
        })
    }
    async fn close(self) {
        #[cfg(target_os = "macos")]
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
                || (matches!(d["bridge"].as_str(), Some("0.2.0" | "0.2.1"))
                    && d["pilot"]["enrolled"] == true))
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
    let unavailable = json!({"available":false,"onsiteMac":cfg!(target_os = "macos")});
    let key = slot(false, &id)?;
    let _opening = links.open_lock(&id)?.lock_owned().await;
    let mut access = Access::load(&app, &key)?;
    if access.root.is_empty() || crate::allow_local(&app, false).is_err() {
        return Ok(unavailable);
    }
    let mut link = None;
    if let Some(ip) = access.ip {
        link = Link::start(ip, &id, &access).await.ok()
    }
    if link.is_none()
        && let Ok(hosts) = discovery::scan(&app, Some(id.clone())).await
        && let Some(host) = hosts.first()
        && let Ok(l) = Link::start(host.ip, &id, &access).await
    {
        access.ip = Some(host.ip);
        access.save(&app, &key)?;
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
        if !cfg!(target_os = "macos") {
            d.remove("pilot");
        } else if let Some(p) = d.get_mut("pilot").and_then(Value::as_object_mut) {
            p.remove("fingerprint");
            #[cfg(target_os = "macos")]
            p.insert("quickConfirm".into(), json!(quick));
        }
    }
    Ok(packet)
}
#[tauri::command]
pub async fn local_lock(links: State<'_, Links>, id: String) -> Result<()> {
    let link = links.get(&id)?;
    #[cfg(target_os = "macos")]
    link.gate.lock().map_err(|_| LOST)?.clear();
    #[cfg(not(target_os = "macos"))]
    let _ = link;
    Ok(())
}
#[cfg(target_os = "macos")]
#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalOptions {
    original_drive: bool,
    #[serde(default)]
    gamepad: bool,
    quick: bool,
}
#[tauri::command]
#[cfg(target_os = "macos")]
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
    let link = links.get(&id)?;
    let approved_window = || window.label() == "main" && window.is_focused().unwrap_or(false);
    if !approved_window() || link.session != session {
        return Err(INVALID.into());
    }
    let request = options.unwrap_or_default();
    let check = link.request("state", &json!({})).await?;
    let d = &check["duck"];
    if d["id"] != id
        || d["gen"] != generation
        || d["owner"] != ""
        || d["pilot"]["enrolled"] != true
        || d["pilot"]["blocked"] != ""
        || request.original_drive != (d["pilot"]["originalDrive"] == true)
        || request.gamepad != (d["pilot"]["gamepad"] == true)
    {
        return Err("Check the original console and current feedback.".into());
    }
    let (revision, recent) = {
        let mut gate = link.gate.lock().map_err(|_| LOST)?;
        let recent = if request.quick {
            Some(
                gate.quick(&id, &session, d)
                    .ok_or("Mac authorization cancelled or expired.")?,
            )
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
        crate::pilot::Scope::from_duck(d),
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
    if links.get(&id)?.session != session || !approved_window() {
        return Err("Mac authorization cancelled or expired.".into());
    }
    {
        let mut gate = link.gate.lock().map_err(|_| LOST)?;
        if gate.revision != revision {
            return Err("Mac authorization cancelled or expired.".into());
        }
        gate.permit = Some(permit);
    }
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
#[cfg(not(target_os = "macos"))]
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
    #[cfg(target_os = "macos")]
    if command["op"] == "claim" {
        let payload = serde_json::to_vec(&command).map_err(|_| INVALID)?;
        let (proof, verified, revision) = link.gate.lock().map_err(|_| LOST)?.sign_claim(
            &link.session,
            command["gen"].as_u64().ok_or(INVALID)?,
            &payload,
        )?;
        let result = link.submit("intent", &command, Some(proof)).await?;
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
    #[cfg(target_os = "macos")]
    link.gate
        .lock()
        .map_err(|_| LOST)?
        .check_input(command["op"].as_str().ok_or(INVALID)?)?;
    #[cfg(not(target_os = "macos"))]
    if command["op"] == "claim" {
        return Err(INVALID.into());
    }
    link.request("intent", &command).await
}
#[tauri::command]
pub async fn forget(app: AppHandle, links: State<'_, Links>, id: String, demo: bool) -> Result<()> {
    let key = slot(demo, &id)?;
    if demo {
        return store(&app, &key, None);
    }
    let _opening = links.open_lock(&id)?.lock_owned().await;
    links.drop_link(&id, None).await;
    store(&app, &key, None)
}
fn route(path: &str, demo: bool) -> Result<Option<(&str, &str)>> {
    if matches!(path, "claim" | "peek") || demo && path == "register" {
        return Ok(None);
    }
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() == 3
        && parts[0] == "d"
        && valid_id(parts[1])
        && (matches!(
            parts[2],
            "issue"
                | "status"
                | "confirm"
                | "deny"
                | "revoke"
                | "terminals"
                | "socket-ticket"
                | "remove"
                | "turn"
        ) || demo && parts[2] == "wipe")
    {
        return Ok(Some((parts[1], parts[2])));
    }
    Err(INVALID.into())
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
    if let Some((id, _)) = scope {
        let key = slot(demo, id)?;
        let auth = Access::load(&app, &key)?;
        req = req.bearer_auth(&auth.credential);
        access = Some(auth)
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
        Access {
            credential: secret.as_str().into(),
            root: String::new(),
            ip: None,
        }
        .save(&app, &key)?;
    }
    if let Some((id, op)) = scope {
        let key = slot(demo, id)?;
        if matches!(op, "wipe" | "remove") {
            store(&app, &key, None)?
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
            auth.save(&app, &key)?
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;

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
        use crate::pilot::Permit;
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
        let permit =
            || Permit::fixture(signer.clone(), id, link.session.clone(), generation, false);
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
        let p = Permit::fixture(signer, id, link.session.clone(), generation, true);
        let proof = p
            .sign(
                &link.session,
                generation,
                &serde_json::to_vec(&original).unwrap(),
            )
            .unwrap();
        let result = link.submit("intent", &original, Some(proof)).await.unwrap();
        assert_eq!(result["receipt"]["stage"], "executed");
        let s = link.request("state", &json!({})).await.unwrap();
        assert_eq!(s["duck"]["pilot"]["originalDrive"], true);
        link.request("close", &json!({})).await.unwrap();
        child.stdin.take();
        assert!(child.wait().unwrap().success());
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
        assert!(route(&format!("d/{id}/issue"), false).is_ok());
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
