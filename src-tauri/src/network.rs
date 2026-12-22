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
    sync::Mutex,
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
pub struct Links(Mutex<HashMap<String, Link>>);
#[derive(Clone)]
struct Link {
    client: Client,
    port: u16,
    id: String,
    session: String,
    auth: std::sync::Arc<Zeroizing<String>>,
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
            port,
            id: id.into(),
            session: String::new(),
            auth: std::sync::Arc::new(Zeroizing::new(access.credential.clone())),
        })
    }
    async fn request(&self, path: &str, data: &Value) -> Result<Value> {
        let r = self
            .client
            .post(format!(
                "https://{}.duck.local:{}/{path}",
                self.id, self.port
            ))
            .bearer_auth(self.auth.as_str())
            .header("X-Farm-Session", &self.session)
            .json(data)
            .send()
            .await
            .map_err(|_| LOST)?;
        if !r.status().is_success() {
            return Err(LOST.into());
        }
        bounded(r).await
    }
    async fn start(ip: Ipv4Addr, id: &str, access: &Access) -> Result<Self> {
        Self::start_port(ip, 47631, id, access).await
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
    fn get(&self, id: &str) -> Result<Link> {
        self.0
            .lock()
            .map_err(|_| LOST)?
            .get(id)
            .cloned()
            .ok_or(LOST.into())
    }
    pub async fn drop_link(&self, id: &str) {
        let link = self.0.lock().ok().and_then(|mut links| links.remove(id));
        if let Some(l) = link {
            let _ = l.request("close", &json!({})).await;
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
    let key = slot(false, &id)?;
    let mut access = Access::load(&app, &key)?;
    if access.root.is_empty() || crate::allow_local(&app, false).is_err() {
        return Ok(json!({"available":false}));
    }
    let mut link = None;
    if let Some(ip) = access.ip {
        link = Link::start(ip, &id, &access).await.ok()
    }
    if link.is_none()
        && let Some(host) = discovery::scan(&app, Some(id.clone())).await?.first()
        && let Ok(l) = Link::start(host.ip, &id, &access).await
    {
        access.ip = Some(host.ip);
        access.save(&app, &key)?;
        link = Some(l)
    }
    let Some(link) = link else {
        return Ok(json!({"available":false}));
    };
    let response = json!({"available":true,"session":link.session});
    links.drop_link(&id).await;
    links.0.lock().map_err(|_| LOST)?.insert(id, link);
    Ok(response)
}
#[tauri::command]
pub async fn local_status(links: State<'_, Links>, id: String) -> Result<Value> {
    links.get(&id)?.request("state", &json!({})).await
}
#[tauri::command]
pub async fn local_close(links: State<'_, Links>, id: String, session: String) -> Result<()> {
    if links.get(&id).is_ok_and(|l| l.session == session) {
        links.drop_link(&id).await
    }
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
    link.request("intent", &command).await
}
#[tauri::command]
pub async fn forget(app: AppHandle, links: State<'_, Links>, id: String, demo: bool) -> Result<()> {
    if !demo {
        links.drop_link(&id).await
    }
    store(&app, &slot(demo, &id)?, None)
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
        let packet = first.request("state", &json!({})).await.unwrap();
        assert_eq!(packet["duck"]["id"], id);
        assert_eq!(packet["duck"]["simulated"], false);
        assert_eq!(packet["duck"]["joints"].as_array().unwrap().len(), 15);
        assert!(packet["duck"]["joints"][0]["actual"].is_null());
        assert_eq!(packet["duck"]["ready"], false);
        assert!(!packet.to_string().contains(&access.credential));
        first.request("close", &json!({})).await.unwrap();
        assert!(first.request("state", &json!({})).await.is_err());
        let second = Link::start_port(ip, port, id, &access).await.unwrap();
        assert_ne!(first.session, second.session);
        assert_eq!(
            second.request("state", &json!({})).await.unwrap()["duck"]["owner"],
            ""
        );
        second.request("close", &json!({})).await.unwrap();
        child.stdin.take();
        assert!(child.wait().unwrap().success());
    }
}
