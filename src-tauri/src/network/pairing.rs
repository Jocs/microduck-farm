use super::*;
use sha2::{Digest, Sha256};
#[cfg(target_os = "ios")]
use std::ffi::CString;

unsafe extern "C" {
    fn farm_find_devices(out: *mut u8, cap: usize) -> usize;
    #[cfg(target_os = "ios")]
    fn farm_verify_owner(id: *const std::ffi::c_char) -> i32;
}
#[derive(serde::Deserialize, serde::Serialize)]
pub(super) struct Candidate {
    pub id: String,
    pub root: String,
    pub ip: Ipv4Addr,
}
impl Candidate {
    fn fingerprint(&self) -> String {
        hex::encode_upper(Sha256::digest(self.root.as_bytes()))[..16].into()
    }
}

pub(super) async fn discover() -> Result<Vec<Candidate>> {
    tokio::task::spawn_blocking(|| {
        let mut b = vec![0u8; 65536];
        // SAFETY: synchronous, writes at most cap bytes, does not retain the buffer.
        let n = unsafe { farm_find_devices(b.as_mut_ptr(), b.len()) };
        let mut rows: Vec<Candidate> = serde_json::from_slice(&b[..n]).map_err(|_| LOST)?;
        rows.retain(|r| {
            valid_id(&r.id)
                && local(r.ip)
                && r.root.len() < 1500
                && Certificate::from_pem(r.root.as_bytes()).is_ok()
        });
        Ok(rows)
    })
    .await
    .map_err(|_| LOST)?
}
pub(super) async fn preferred(app: &AppHandle, id: &str, key: String) -> Result<(String, Access)> {
    // Keep the 0.4.0 Keychain slot for both platforms. Use the same cache
    // and lock handling as the original slot. Never fall back on denial.
    let paired = format!("phone-{id}");
    match Access::load(app, &paired).await {
        Ok(access) => Ok((paired, access)),
        Err(e) if e == crate::vault::MISSING_ACCESS => {
            let access = Access::load(app, &key).await?;
            Ok((key, access))
        }
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn find_devices() -> Result<Value> {
    let rows = discover().await?;
    Ok(Value::Array(
        rows.into_iter()
            .map(|r| json!({"id":r.id,"ip":r.ip,"fingerprint":r.fingerprint()}))
            .collect(),
    ))
}
#[tauri::command]
pub async fn pair_device(
    app: AppHandle,
    links: State<'_, Links>,
    id: String,
    ip: Ipv4Addr,
    fingerprint: String,
    code: String,
) -> Result<()> {
    if !valid_id(&id) || !local(ip) || code.len() != 8 || !code.bytes().all(|v| v.is_ascii_digit())
    {
        return Err(INVALID.into());
    }
    let _opening = links.open_lock(&id)?.lock_owned().await;
    let row = discover()
        .await?
        .into_iter()
        .find(|r| r.id == id && r.ip == ip && r.fingerprint() == fingerprint)
        .ok_or(LOST)?;
    let key = format!("phone-{id}");
    let public = crate::pilot::enroll(&app)?;
    let mut secret = Zeroizing::new([0u8; 32]);
    getrandom::fill(secret.as_mut()).map_err(|_| LOST)?;
    let access = Access {
        ip: Some(ip),
        root: row.root,
        credential: hex::encode(secret.as_slice()),
    };
    let link = Link::new(ip, 47631, &id, &access)?;
    let result = link
        .request(
            if cfg!(target_os="ios") {"pair-ios"} else {"pair-device"},
            &json!({"code":code,"public":public,"credential":access.credential,"platform":if cfg!(target_os="ios") {"iOS"} else {"macOS"}}),
        )
        .await?;
    if result["id"] != id || result["paired"] != true {
        return Err(LOST.into());
    }
    access.save(&app, &key).await?;
    links.drop_link(&id, None).await;
    Ok(())
}
#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn phone_verify(links: State<'_, Links>, id: String, session: String) -> Result<()> {
    let link = links.for_session(&id, &session)?;
    let revision = link.gate.lock().map_err(|_| LOST)?.revision;
    let short = CString::new(id[26..].to_ascii_uppercase()).map_err(|_| INVALID)?;
    let ok = tokio::task::spawn_blocking(move || unsafe { farm_verify_owner(short.as_ptr()) })
        .await
        .map_err(|_| INVALID)?;
    crate::pilot::prompt_result(ok)?;
    links.current_gate(&link, revision)?.verified_owner();
    Ok(())
}
