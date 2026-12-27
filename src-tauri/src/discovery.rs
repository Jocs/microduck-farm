use crate::{ssh::local, vault::valid_id};
use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::Serialize;
use std::{
    net::Ipv4Addr,
    time::{Duration, Instant},
};

#[derive(Clone, Serialize)]
pub struct Nearby {
    pub name: String,
    pub ip: Ipv4Addr,
    pub id: String,
    pub authenticated: bool,
}

// A multicast response is only a hint. Prefer the endpoint of a live,
// pinned session even when the LAN does not carry discovery traffic.
pub fn include_connected(
    scanned: Result<Vec<Nearby>, String>,
    connected: Option<Nearby>,
) -> Result<Vec<Nearby>, String> {
    let Some(current) = connected else {
        return scanned;
    };
    let mut results = scanned.unwrap_or_default();
    results.retain(|d| d.ip != current.ip && d.id != current.id);
    results.insert(0, current);
    results.truncate(32);
    Ok(results)
}
fn browse(find: Option<String>) -> Result<Vec<Nearby>, String> {
    let denied = "Local discovery unavailable. Allow Local Network access in system settings or enter the address.";
    let mdns = ServiceDaemon::new().map_err(|_| denied)?;
    let names = if find.is_some() {
        vec!["_duckfarm._tcp.local."]
    } else {
        vec!["_duckfarm._tcp.local.", "_ssh._tcp.local."]
    };
    let mut receivers = vec![];
    for name in &names {
        if let Ok(rx) = mdns.browse(name) {
            receivers.push(rx)
        }
    }
    if receivers.is_empty() {
        let _ = mdns.shutdown();
        return Err(denied.into());
    }
    let mut results: Vec<Nearby> = vec![];
    let end = Instant::now() + Duration::from_millis(if find.is_some() { 1100 } else { 3100 });
    'collect: while Instant::now() < end {
        for r in &receivers {
            if let Ok(ServiceEvent::ServiceResolved(info)) =
                r.recv_timeout(Duration::from_millis(55))
            {
                let id = info
                    .get_property_val_str("id")
                    .filter(|s| valid_id(s))
                    .unwrap_or_default();
                let name = info
                    .get_hostname()
                    .trim_end_matches(".local.")
                    .chars()
                    .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
                    .take(48)
                    .collect::<String>();
                if find.as_ref().is_some_and(|v| v != id) {
                    continue;
                }
                if id.is_empty()
                    && !["kissqy", "zero", "radxa", "duck"]
                        .iter()
                        .any(|v| name.to_lowercase().contains(v))
                {
                    continue;
                }
                for ip in info.get_addresses_v4() {
                    if !local(ip) {
                        continue;
                    }
                    if let Some(v) = results.iter_mut().find(|v| v.ip == ip) {
                        if !id.is_empty() {
                            v.id = id.into()
                        }
                    } else {
                        results.push(Nearby {
                            name: name.clone(),
                            ip,
                            id: id.into(),
                            authenticated: false,
                        })
                    }
                    if results.len() >= 32 || find.is_some() {
                        break 'collect;
                    }
                }
            }
        }
    }
    for name in names {
        let _ = mdns.stop_browse(name);
    }
    let _ = mdns.shutdown();
    Ok(results)
}
pub async fn scan(_app: &tauri::AppHandle, id: Option<String>) -> Result<Vec<Nearby>, String> {
    #[cfg(target_os = "android")]
    crate::vault::call(_app, "scan", "", None)?;
    let found = tokio::task::spawn_blocking(move || browse(id))
        .await
        .map_err(|_| "Discovery interrupted.".to_string());
    #[cfg(target_os = "android")]
    crate::vault::call(_app, "stopScan", "", None)?;
    found?
}
