//! Start V377's status listener when its input mode is explicitly null.
//! This short-lived stock web session never receives Farm credentials and
//! cannot supply motion feedback to Farm. Input stays on the signed Bridge path.
use super::{Links, Result, bounded, check_webpad_link, idle_webpad_link, local};
use reqwest::{
    Client, RequestBuilder, Response,
    header::{COOKIE, HeaderValue, SET_COOKIE},
    redirect::Policy,
};
use serde_json::{Value, json};
use std::{
    net::Ipv4Addr,
    time::{Duration, Instant},
};
use tokio::sync::{Mutex, Notify};

const UNAVAILABLE: &str = "Could not check joystick mode.";

#[derive(Default)]
pub(super) struct Check {
    busy: Mutex<()>,
    cancelled: Notify,
}

impl Check {
    pub(super) fn cancel(&self) {
        self.cancelled.notify_waiters();
    }

    async fn run(&self, check: impl Future<Output = Result<()>>) -> Result<()> {
        // Never queue a request across a change of selection or authorization.
        let _busy = self.busy.try_lock().map_err(|_| UNAVAILABLE)?;
        tokio::select! {
            biased;
            _ = self.cancelled.notified() => Err(UNAVAILABLE.into()),
            result = tokio::time::timeout(Duration::from_secs(5), check) => result.map_err(|_| UNAVAILABLE)?,
        }
    }
}

pub(super) async fn prepare(
    window: &tauri::Window,
    links: &Links,
    id: &str,
    session: &str,
) -> Result<()> {
    let check = links.for_session(id, session)?.webpad;
    check
        .run(async {
            let (link, revision) = idle_webpad_link(window, links, id, session).await?;
            if let Some(pending) = inspect(link.ip, 8091).await? {
                // Refresh the pinned peer's guard after the untrusted HTTP reads.
                idle_webpad_link(window, links, id, session).await?;
                check_webpad_link(window, links, &link, revision)?;
                pending.connect().await?;
            }
            Ok(())
        })
        .await
}

async fn send(request: RequestBuilder) -> Result<Response> {
    let response = request.send().await.map_err(|_| UNAVAILABLE)?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(UNAVAILABLE.into());
    }
    Ok(response)
}

// Forward only the stock server's own cookie to the same numeric origin.
// No ambient cookie jar, redirect, proxy or desktop auth is involved.
fn cookie(response: &Response) -> Result<HeaderValue> {
    let mut values = response.headers().get_all(SET_COOKIE).iter();
    let pair = values
        .next()
        .and_then(|h| h.to_str().ok())
        .and_then(|v| v.split(';').next())
        .ok_or(UNAVAILABLE)?;
    let mut fields = pair
        .strip_prefix("microduck_session=")
        .ok_or(UNAVAILABLE)?
        .split('.');
    let hex_field = |s: &str, len| {
        s.len() == len
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    };
    if values.next().is_some()
        || !fields
            .next()
            .is_some_and(|s| s.len() == 10 && s.bytes().all(|b| b.is_ascii_digit()))
        || !fields.next().is_some_and(|s| hex_field(s, 32))
        || !fields.next().is_some_and(|s| hex_field(s, 64))
        || fields.next().is_some()
    {
        return Err(UNAVAILABLE.into());
    }
    let mut value = HeaderValue::from_str(pair).map_err(|_| UNAVAILABLE)?;
    value.set_sensitive(true);
    Ok(value)
}

fn idle(status: &Value) -> bool {
    let m = &status["behavior_motion"];
    status.get("input_mode") == Some(&Value::Null)
        && status["online"] == true
        && status["firmware"] == "65d6914-feetech-ft6-control.141"
        && status["mode"] == "motion"
        && status["phase"] == "control"
        && status["servo_online"] == 15
        && status["servo_total"] == 15
        && status["servo_sample_fresh"] == true
        && status["imu_ready"] == true
        && status["battery_v"]
            .as_f64()
            .is_some_and(|v| (7.0..=8.5).contains(&v))
        && status["hottest_servo_c"].as_f64().is_some_and(|t| t < 60.0)
        && status["physical_gamepad"] == false
        && status["controlled"] == false
        && m["mode"] == "motion"
        && m["phase"] == "control"
        && m["homed"].is_boolean()
        && m["policy_enabled"] == false
        && m["active"] == "none"
}

struct Pending {
    request: RequestBuilder,
    started: Instant,
    source_age_ms: f64,
}

async fn inspect(ip: Ipv4Addr, port: u16) -> Result<Option<Pending>> {
    if !local(ip) {
        return Err(UNAVAILABLE.into());
    }
    let base = format!("http://{ip}:{port}/api/mobile");
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_millis(720))
        .timeout(Duration::from_millis(1600))
        .build()
        .map_err(|_| UNAVAILABLE)?;
    let health = bounded(send(client.get(format!("{base}/health"))).await?).await?;
    if health["ready"] != true || health["version"] != "1.0.377" {
        return Err(UNAVAILABLE.into());
    }
    let response = send(client.get(format!("{base}/hello"))).await?;
    let session = cookie(&response)?;
    let hello = bounded(response).await?;
    if hello["port"] != port || hello["addresses"] != json!([ip]) {
        return Err(UNAVAILABLE.into());
    }
    let started = Instant::now();
    let status = bounded(
        send(
            client
                .get(format!("{base}/status"))
                .header(COOKIE, session.clone()),
        )
        .await?,
    )
    .await?;
    // Another console may already have started the listener. No mode changes.
    if status["input_mode"] == "drive" {
        return Ok(None);
    }
    if !idle(&status) {
        return Err(UNAVAILABLE.into());
    }
    let source_age_ms = status["servo_sample_age_ms"].as_f64().ok_or(UNAVAILABLE)?;
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| UNAVAILABLE)?;
    let request = client
        .post(format!("{base}/control"))
        .header(COOKIE, session)
        .json(&json!({"action":"connect", "client":hex::encode(nonce), "seq":1}));
    Ok(Some(Pending {
        request,
        started,
        source_age_ms,
    }))
}

impl Pending {
    async fn connect(self) -> Result<()> {
        if self.source_age_ms < 0.
            || self.source_age_ms + self.started.elapsed().as_secs_f64() * 1000. > 1000.
        {
            return Err(UNAVAILABLE.into());
        }
        let result = bounded(send(self.request).await?).await?;
        if result["accepted"] == true
            && result["available"] == true
            && result["input_mode"] == "drive"
            && result["input_active"] == false
            && result["real_connected"] == false
            && result.get("owner").is_some_and(|v| v.is_null() || v == "")
        {
            Ok(())
        } else {
            Err(UNAVAILABLE.into())
        }
    }
}

#[cfg(test)]
mod tests;
