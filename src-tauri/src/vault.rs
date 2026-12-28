#[cfg(target_os = "macos")]
pub(crate) mod session;

use serde::{Deserialize, Serialize};
use std::net::Ipv4Addr;
use tauri::AppHandle;
use zeroize::{Zeroize, Zeroizing};
const SERVICE: &str = "dev.microduckfarm.app.v1";
pub(crate) const MISSING_ACCESS: &str = "Authorization missing or revoked. Add this duck again.";
const DENIED: &str = "Secure storage unavailable. Unlock this device and check app permissions.";
#[derive(Clone, Default, Deserialize, Serialize)]
pub struct Access {
    pub credential: String,
    pub root: String,
    pub ip: Option<Ipv4Addr>,
}
impl Drop for Access {
    fn drop(&mut self) {
        self.credential.zeroize()
    }
}
pub fn slot(demo: bool, id: &str) -> Result<String, String> {
    if !valid_id(id) {
        return Err("Invalid duck identity.".into());
    }
    Ok(format!("{}-{id}", if demo { "sandbox" } else { "bridge" }))
}
pub fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
impl Access {
    fn save_record(app: &AppHandle, key: &str, record: Option<&Self>) -> Result<(), String> {
        let Some(record) = record else {
            return store(app, key, None);
        };
        let s = Zeroizing::new(serde_json::to_string(record).map_err(|_| DENIED)?);
        store(app, key, Some(&s))
    }
    fn load_record(app: &AppHandle, key: &str) -> Result<Self, String> {
        let value = Zeroizing::new(read(app, key)?.ok_or(MISSING_ACCESS)?);
        serde_json::from_str(&value).map_err(|_| DENIED.into())
    }
    pub async fn load(app: &AppHandle, key: &str) -> Result<Self, String> {
        #[cfg(target_os = "macos")]
        return session::load(app, key).await;
        #[cfg(not(target_os = "macos"))]
        Self::load_record(app, key)
    }
    pub async fn save(self, app: &AppHandle, key: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return session::save(app, key, Some(self), false).await;
        #[cfg(not(target_os = "macos"))]
        Self::save_record(app, key, Some(&self))
    }
    pub async fn refresh(self, app: &AppHandle, key: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return session::save(app, key, Some(self), true).await;
        #[cfg(not(target_os = "macos"))]
        self.save(app, key).await
    }
    pub async fn delete(app: &AppHandle, key: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        return session::save(app, key, None, false).await;
        #[cfg(not(target_os = "macos"))]
        Self::save_record(app, key, None)
    }
}
#[tauri::command]
pub fn retry_storage(id: String, demo: bool) -> Result<(), String> {
    let key = slot(demo, &id)?;
    #[cfg(target_os = "macos")]
    {
        session::retry(&key)?;
        if !demo {
            session::retry(&format!("phone-{id}"))?;
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = key;
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn read(_: &AppHandle, key: &str) -> Result<Option<String>, String> {
    match security_framework::passwords::get_generic_password(SERVICE, key) {
        Ok(b) => Ok(Some(String::from_utf8(b).map_err(|_| DENIED)?)),
        Err(e) if e.code() == -25300 => Ok(None),
        Err(_) => Err(DENIED.into()),
    }
}
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn store(_: &AppHandle, key: &str, value: Option<&str>) -> Result<(), String> {
    use security_framework::passwords::*;
    let result = match value {
        // The operator identity and its LAN token must never migrate to a
        // different phone. Updating an existing entry preserves its ACL.
        #[cfg(target_os = "ios")]
        Some(value)
            if (key == crate::pilot::KEY || key.starts_with("phone-"))
                && matches!(get_generic_password(SERVICE, key), Err(e) if e.code()==-25300) =>
        {
            use security_framework::access_control::{ProtectionMode, SecAccessControl};
            let mut options = PasswordOptions::new_generic_password(SERVICE, key);
            let protection = ProtectionMode::AccessibleWhenUnlockedThisDeviceOnly;
            options.set_access_control(
                SecAccessControl::create_with_protection(Some(protection), 0)
                    .map_err(|_| DENIED)?,
            );
            set_generic_password_options(value.as_bytes(), options)
        }
        Some(value) => set_generic_password(SERVICE, key, value.as_bytes()),
        None => delete_generic_password(SERVICE, key),
    };
    match result {
        Ok(()) => Ok(()),
        Err(e) if value.is_none() && e.code() == -25300 => Ok(()),
        Err(_) => Err(DENIED.into()),
    }
}
#[cfg(windows)]
pub fn read(_: &AppHandle, key: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(SERVICE, key).map_err(|_| DENIED)?;
    match entry.get_password() {
        Ok(data) => Ok(Some(data)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(DENIED.into()),
    }
}
#[cfg(windows)]
pub fn store(_: &AppHandle, key: &str, value: Option<&str>) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, key).map_err(|_| DENIED)?;
    match value {
        Some(v) => entry.set_password(v).map_err(|_| DENIED.into()),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(DENIED.into()),
        },
    }
}
#[cfg(target_os = "android")]
pub fn call(
    app: &AppHandle,
    op: &str,
    key: &str,
    value: Option<&str>,
) -> Result<serde_json::Value, String> {
    use tauri::Manager;
    app.state::<tauri::plugin::PluginHandle<tauri::Wry>>()
        .run_mobile_plugin(
            "access",
            serde_json::json!({"service":SERVICE,"op":op,"key":key,"value":value}),
        )
        .map_err(|_| DENIED.into())
}
#[cfg(target_os = "android")]
pub fn read(app: &AppHandle, key: &str) -> Result<Option<String>, String> {
    Ok(call(app, "read", key, None)?
        .get("value")
        .and_then(|v| v.as_str())
        .map(String::from))
}
#[cfg(target_os = "android")]
pub fn store(app: &AppHandle, key: &str, value: Option<&str>) -> Result<(), String> {
    call(
        app,
        if value.is_some() { "save" } else { "erase" },
        key,
        value,
    )
    .map(|_| ())
}
#[cfg(not(any(target_os = "macos", target_os = "ios", windows, target_os = "android")))]
pub fn read(_: &AppHandle, _: &str) -> Result<Option<String>, String> {
    Err(DENIED.into())
}
#[cfg(not(any(target_os = "macos", target_os = "ios", windows, target_os = "android")))]
pub fn store(_: &AppHandle, _: &str, _: Option<&str>) -> Result<(), String> {
    Err(DENIED.into())
}
