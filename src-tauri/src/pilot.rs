use crate::vault;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};
use std::{
    ffi::{CString, c_char},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::AppHandle;
use zeroize::Zeroizing;

pub(crate) const KEY: &str = "local-pilot-v1";
#[cfg(target_os = "ios")]
pub(crate) const DENIED: &str = "iOS authorization cancelled or expired.";
#[cfg(target_os = "macos")]
pub(crate) const DENIED: &str = "Mac authorization cancelled or expired.";
#[cfg(target_os = "ios")]
const MISSING: &str = "Pair again with a new pairing code.";
#[cfg(target_os = "macos")]
const MISSING: &str = "Enable on-site controls when installing Bridge from this Mac.";
const DOMAIN: &[u8] = b"microduck-farm/local-pilot/v1\n";

const ORIGINAL_DOMAIN: &[u8] = b"microduck-farm/local-pilot/v2/kissqy-v377\n";
const GAMEPAD_DOMAIN: &[u8] = b"microduck-farm/local-pilot/v3/gamepad-v377\n";
const GAMEPAD_LEFT_KICK_DOMAIN: &[u8] = b"microduck-farm/local-pilot/v4/gamepad-v377-lb\n";

// The scope is included in the native prompt, quick-confirmation cache,
// signed payload and signature domain. Never widen an existing approval.
#[derive(Clone, Copy, PartialEq)]
#[repr(i32)]
pub enum Scope {
    Legacy = 0,
    Original = 1,
    Gamepad = 2,
    GamepadLeftKick = 3,
}

impl Scope {
    pub fn from_flags(original: bool, gamepad: bool, left_kick: bool) -> Option<Self> {
        match (original, gamepad, left_kick) {
            (false, false, false) => Some(Self::Legacy),
            (true, false, false) => Some(Self::Original),
            (true, true, false) => Some(Self::Gamepad),
            (true, true, true) => Some(Self::GamepadLeftKick),
            _ => None,
        }
    }
    pub fn from_duck(duck: &serde_json::Value) -> Option<Self> {
        let pilot = duck["pilot"].as_object()?;
        // Older Bridges omit newer capability flags. Reject malformed ones.
        let flag = |name| {
            pilot
                .get(name)
                .map_or(Some(false), serde_json::Value::as_bool)
        };
        Self::from_flags(flag("originalDrive")?, flag("gamepad")?, flag("leftKick")?)
    }
}

const RECHECK: Duration = Duration::from_secs(5 * 60);

unsafe extern "C" {
    #[cfg(target_os = "ios")]
    fn farm_bind_pilot_view(view: *mut std::ffi::c_void);
    #[cfg(target_os = "ios")]
    fn farm_watch_ios(notify: extern "C" fn(bool), changed: extern "C" fn());
    #[cfg(target_os = "ios")]
    fn farm_foreground() -> bool;
    #[cfg(target_os = "macos")]
    fn farm_watch_pilot(session_event: extern "C" fn(u8, bool));
    fn farm_pilot_epoch() -> u64;
    pub(crate) fn farm_confirm_pilot(short_id: *const c_char, scope: i32, quick: i32) -> i32;
}

// Only explicit confirmation returns 1. Distinguish presentation errors from cancellation.
pub(crate) fn prompt_result(result: i32) -> Result<(), String> {
    match result {
        1 => Ok(()),
        #[cfg(target_os = "ios")]
        -1 => Err("Return to the app and try taking control again.".into()),
        #[cfg(target_os = "ios")]
        -2 => Err("Cannot show the control dialog. Close other dialogs and try again.".into()),
        #[cfg(target_os = "ios")]
        -3 => Err("Control confirmation timed out. Try again.".into()),
        #[cfg(target_os = "ios")]
        -4 => Err("Control confirmation cancelled.".into()),
        #[cfg(target_os = "ios")]
        -5 => {
            Err("Owner verification did not complete. Try Face ID or your passcode again.".into())
        }
        #[cfg(target_os = "ios")]
        -6 => Err("App locked or backgrounded during verification. Take control again.".into()),
        #[cfg(target_os = "ios")]
        -7 => Err("The control window did not reactivate after verification.".into()),
        #[cfg(target_os = "ios")]
        -8 => Err("The control dialog was interrupted. Take control again.".into()),
        _ => Err(DENIED.into()),
    }
}

pub(crate) fn key(app: &AppHandle, create: bool) -> Result<SigningKey, String> {
    let mut seed = Zeroizing::new([0u8; 32]);
    if let Some(secret) = vault::read(app, KEY)? {
        let secret = Zeroizing::new(secret);
        hex::decode_to_slice(secret.as_bytes(), seed.as_mut()).map_err(|_| MISSING)?;
    } else if create {
        getrandom::fill(seed.as_mut()).map_err(|_| MISSING)?;
        let secret = Zeroizing::new(hex::encode(seed.as_ref() as &[u8]));
        vault::store(app, KEY, Some(&secret))?;
    } else {
        return Err(MISSING.into());
    }
    Ok(SigningKey::from_bytes(&seed))
}
pub fn enroll(app: &AppHandle) -> Result<String, String> {
    Ok(hex::encode(key(app, true)?.verifying_key().as_bytes()))
}

// Only the native side of the pinned link can hold a recent owner check.
// It grants no control. Each claim still needs a new native approval, including
// during the non-sliding five-minute window.
#[derive(Clone)]
pub struct Verification {
    signer: Arc<SigningKey>,
    duck: String,
    session: String,
    scope: Scope,
    epoch: u64,
    pub until: Instant,
}

#[cfg(target_os = "ios")]
pub fn observe_ios(app: AppHandle) {
    static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
    extern "C" fn changed() {
        if let Some(view) = APP.get().and_then(|a| a.get_webview_window("main")) {
            let _ = view.eval("window.dispatchEvent(new Event('farm-path-change'))");
        }
    }
    extern "C" fn notify(active: bool) {
        use tauri::Manager;
        if let Some(view) = APP.get().and_then(|a| a.get_webview_window("main")) {
            let _ = view.eval(if active {
                "window.dispatchEvent(new Event('farm-resume'))"
            } else {
                "window.dispatchEvent(new Event('farm-suspend'))"
            });
        }
    }
    use tauri::Manager;
    if let Some(main) = app.get_webview_window("main") {
        // Tauri runs this callback on the UI thread. UIKit keeps a weak
        // reference, so closing the WebView disables the presenter.
        let _ = main.with_webview(|view| unsafe { farm_bind_pilot_view(view.inner()) });
    }
    // SAFETY: installed once during setup. The callback lives for the process.
    if APP.set(app).is_ok() {
        unsafe { farm_watch_ios(notify, changed) }
    }
}
#[cfg(target_os = "macos")]
pub fn observe() {
    unsafe { farm_watch_pilot(vault::session::event) }
}

#[cfg(target_os = "ios")]
pub fn foreground() -> bool {
    unsafe { farm_foreground() }
}
pub(crate) fn epoch() -> u64 {
    // SAFETY: a process-local atomic generation. No pointers cross the ABI.
    unsafe { farm_pilot_epoch() }
}

impl Verification {
    fn current(&self) -> bool {
        Instant::now() < self.until && self.epoch == epoch()
    }
    fn matches(&self, id: &str, session: &str, scope: Scope, fingerprint: &str) -> bool {
        self.current()
            && self.duck == id
            && self.session == session
            && self.scope == scope
            && hex::encode(Sha256::digest(self.signer.verifying_key().as_bytes())) == fingerprint
    }
}

#[derive(Default)]
pub struct Gate {
    pub permit: Option<Permit>,
    pub recent: Option<Verification>,
    pub revision: u64,
    // Remember only the lock/sleep generation for ongoing input. The private
    // key and the five-minute recheck window can expire mid-session.
    signed_epoch: Option<u64>,
    #[cfg(target_os = "ios")]
    owner_check: Option<(u64, Instant)>,
}

impl Gate {
    #[cfg(target_os = "ios")]
    pub fn verified_owner(&mut self) {
        self.owner_check = Some((epoch(), Instant::now()));
    }
    #[cfg(target_os = "ios")]
    pub fn take_owner_check(&mut self) -> bool {
        self.owner_check.take().is_some_and(|(e, t)| {
            e == epoch() && foreground() && t.elapsed() < Duration::from_secs(5)
        })
    }
    pub fn clear(&mut self) {
        #[cfg(target_os = "ios")]
        {
            self.owner_check = None;
        }
        self.recent = None;
        self.permit = None;
        self.signed_epoch = None;
        self.revision = self.revision.wrapping_add(1);
    }

    pub fn sign_claim(
        &mut self,
        session: &str,
        generation: u64,
        body: &[u8],
    ) -> Result<(String, Verification, u64), String> {
        let permit = self.permit.take().ok_or(DENIED)?;
        let verified = permit.verified.clone();
        let proof = permit.sign(session, generation, body)?;
        self.signed_epoch = Some(verified.epoch);
        Ok((proof, verified, self.revision))
    }

    pub fn check_input(&self, op: &str) -> Result<(), String> {
        // The Bridge still verifies the lease, sequence and generation.
        // A lock must never prevent a release or stop from reaching it.
        #[cfg(target_os = "ios")]
        if !matches!(op, "stop" | "release") && !foreground() {
            return Err(DENIED.into());
        }
        if matches!(op, "walk" | "drive" | "action" | "pulse") && self.signed_epoch != Some(epoch())
        {
            return Err(DENIED.into());
        }
        Ok(())
    }

    pub fn expire(&mut self) {
        if self.recent.as_ref().is_some_and(|v| !v.current()) {
            self.recent = None;
        }
        if self.permit.as_ref().is_some_and(Permit::expired) {
            self.permit = None;
        }
    }

    pub fn quick(
        &mut self,
        id: &str,
        session: &str,
        duck: &serde_json::Value,
    ) -> Option<Verification> {
        self.expire();
        let p = &duck["pilot"];
        if duck["id"] != id
            || duck["owner"] != ""
            || p["enrolled"] != true
            || p["released"] != true
            || p["blocked"] != ""
            || p["input"] != ""
            || p["pending"] != ""
        {
            return None;
        }
        let v = self.recent.as_ref()?;
        v.matches(
            id,
            session,
            Scope::from_duck(duck)?,
            p["fingerprint"].as_str()?,
        )
        .then(|| v.clone())
    }
}

pub struct Permit {
    pub verified: Verification,
    generation: u64,
    deadline: Instant,
}
impl Permit {
    #[cfg(test)]
    pub fn fixture(
        signer: SigningKey,
        id: &str,
        session: String,
        generation: u64,
        scope: Scope,
    ) -> Self {
        Self {
            verified: Verification {
                signer: Arc::new(signer),
                duck: id.into(),
                session,
                scope,
                epoch: epoch(),
                until: Instant::now() + RECHECK,
            },
            generation,
            deadline: Instant::now() + Duration::from_secs(4),
        }
    }
    fn expired(&self) -> bool {
        Instant::now() >= self.deadline || !self.verified.current()
    }
    pub async fn request(
        app: &AppHandle,
        id: &str,
        session: String,
        generation: u64,
        fingerprint: &str,
        scope: Scope,
        recent: Option<Verification>,
    ) -> Result<Self, String> {
        if !vault::valid_id(id) {
            return Err(DENIED.into());
        }
        let quick = recent.is_some();
        let start = epoch();
        let mut verified = match recent {
            Some(v) if v.matches(id, &session, scope, fingerprint) => v,
            Some(_) => return Err(DENIED.into()),
            None => {
                let signer = key(app, false)?;
                if hex::encode(Sha256::digest(signer.verifying_key().as_bytes())) != fingerprint {
                    return Err(MISSING.into());
                }
                Verification {
                    signer: Arc::new(signer),
                    duck: id.into(),
                    session,
                    scope,
                    epoch: start,
                    until: Instant::now() + RECHECK,
                }
            }
        };
        let short = CString::new(id[26..].to_ascii_uppercase()).map_err(|_| DENIED)?;
        // SAFETY: the six validated hex digits live until the call returns.
        // Neither the dialog text nor its decision comes from the WebView.
        let valid = tokio::task::spawn_blocking(move || unsafe {
            farm_confirm_pilot(short.as_ptr(), scope as i32, i32::from(quick))
        })
        .await
        .map_err(|_| DENIED)?;
        prompt_result(valid)?;
        if !verified.current() {
            return Err(DENIED.into());
        }
        if !quick {
            verified.until = Instant::now() + RECHECK;
        }
        Ok(Self {
            verified,
            generation,
            deadline: Instant::now() + Duration::from_secs(4),
        })
    }

    pub fn sign(self, session: &str, generation: u64, body: &[u8]) -> Result<String, String> {
        let claim: serde_json::Value = serde_json::from_slice(body).map_err(|_| DENIED)?;
        let (domain, data) = match self.verified.scope {
            Scope::GamepadLeftKick => (
                GAMEPAD_LEFT_KICK_DOMAIN,
                serde_json::json!({"confirm":true,"value":"gamepad-v377-lb"}),
            ),
            Scope::Gamepad => (
                GAMEPAD_DOMAIN,
                serde_json::json!({"confirm":true,"value":"gamepad-v377"}),
            ),
            Scope::Original => (
                ORIGINAL_DOMAIN,
                serde_json::json!({"confirm":true,"value":"kissqy-v377"}),
            ),
            Scope::Legacy => (DOMAIN, serde_json::json!({"confirm":true})),
        };
        if self.expired()
            || session != self.verified.session
            || generation != self.generation
            || claim["op"] != "claim"
            || claim["data"] != data
            || claim["duck"] != self.verified.duck
            || claim["session"] != session
            || claim["gen"] != generation
        {
            return Err(DENIED.into());
        }
        Ok(hex::encode(
            self.verified
                .signer
                .sign(&[domain, body].concat())
                .to_bytes(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const ID: &str = "0123456789abcdef0123456789abcdef";
    const SESSION: &str = "current-session";
    fn sample(original: bool) -> Permit {
        Permit::fixture(
            SigningKey::from_bytes(&[31; 32]),
            ID,
            SESSION.into(),
            7,
            if original {
                Scope::Original
            } else {
                Scope::Legacy
            },
        )
    }
    #[test]
    fn full_gamepad_requires_its_own_scope() {
        let claim = json!({"op":"claim","duck":ID,"session":SESSION,"gen":7,"data":{"confirm":true,"value":"gamepad-v377"}});
        let body = serde_json::to_vec(&claim).unwrap();
        assert!(sample(true).sign(SESSION, 7, &body).is_err());
        let mut pad = sample(true);
        pad.verified.scope = Scope::Gamepad;
        let expected = pad.verified.signer.sign(&[GAMEPAD_DOMAIN, &body].concat());
        assert_eq!(
            pad.sign(SESSION, 7, &body).unwrap(),
            hex::encode(expected.to_bytes())
        );
    }
    #[test]
    fn left_kick_requires_its_exact_claim_and_a_separate_signature_domain() {
        let pad = |scope| {
            let mut p = sample(true);
            p.verified.scope = scope;
            p
        };
        let claim = |data| {
            serde_json::to_vec(
                &json!({"op":"claim","duck":ID,"session":SESSION,"gen":7,"data":data}),
            )
            .unwrap()
        };
        let body = claim(json!({"confirm":true,"value":"gamepad-v377-lb"}));
        for scope in [Scope::Legacy, Scope::Original, Scope::Gamepad] {
            assert!(pad(scope).sign(SESSION, 7, &body).is_err());
        }
        let permit = pad(Scope::GamepadLeftKick);
        let domain: &[u8] = b"microduck-farm/local-pilot/v4/gamepad-v377-lb\n";
        let expected = permit.verified.signer.sign(&[domain, &body].concat());
        assert_eq!(
            permit.sign(SESSION, 7, &body).unwrap(),
            hex::encode(expected.to_bytes())
        );
        for data in [
            json!({"confirm":true,"value":"gamepad-v377"}),
            json!({"confirm":false,"value":"gamepad-v377-lb"}),
            json!({"confirm":true,"value":"gamepad-v377-lb","extra":true}),
        ] {
            assert!(
                pad(Scope::GamepadLeftKick)
                    .sign(SESSION, 7, &claim(data))
                    .is_err()
            );
        }
    }
    #[test]
    fn quick_confirmation_cannot_cross_left_kick_scope() {
        let mut verified = sample(true).verified;
        let key = hex::encode(Sha256::digest(verified.signer.verifying_key().as_bytes()));
        let mut duck = json!({"id":ID,"owner":"","pilot":{"enrolled":true,"released":true,"blocked":"",
            "input":"","pending":"","originalDrive":true,"gamepad":true,"fingerprint":key}});
        let mut gate = Gate::default();
        for scope in [Scope::Gamepad, Scope::GamepadLeftKick] {
            verified.scope = scope;
            gate.recent = Some(verified.clone());
            for enabled in [false, true] {
                duck["pilot"]["leftKick"] = json!(enabled);
                assert_eq!(
                    gate.quick(ID, SESSION, &duck).is_some(),
                    enabled == (scope == Scope::GamepadLeftKick)
                );
            }
        }
    }
    #[test]
    fn quick_confirmation_is_local_non_sliding_and_requires_a_clean_release() {
        let verified = sample(true).verified;
        let until = verified.until;
        let key = hex::encode(Sha256::digest(verified.signer.verifying_key().as_bytes()));
        let d = json!({"id":ID,"owner":"","pilot":{"enrolled":true,"released":true,"blocked":"",
            "input":"","pending":"","originalDrive":true,"fingerprint":key}});
        let mut gate = Gate::default();
        assert!(gate.quick(ID, SESSION, &d).is_none());
        gate.recent = Some(verified.clone());
        assert_eq!(gate.quick(ID, SESSION, &d).unwrap().until, until);
        assert!(gate.quick(ID, "new-session", &d).is_none());
        let mut other = d.clone();
        other["id"] = json!("other");
        assert!(gate.quick("other", SESSION, &other).is_none());
        for (name, value) in [
            ("originalDrive", json!(false)),
            ("gamepad", json!(true)),
            ("enrolled", json!(false)),
            ("released", json!(false)),
            ("blocked", json!("fault")),
            ("pending", json!("home")),
            ("input", json!("drive")),
            ("fingerprint", json!("wrong")),
        ] {
            let mut invalid = d.clone();
            invalid["pilot"][name] = value;
            assert!(gate.quick(ID, SESSION, &invalid).is_none());
        }
        assert_eq!(gate.quick(ID, SESSION, &d).unwrap().until, until);
        gate.recent.as_mut().unwrap().until = Instant::now();
        assert!(gate.quick(ID, SESSION, &d).is_none() && gate.recent.is_none());
        gate.recent = Some(verified.clone());
        gate.recent.as_mut().unwrap().epoch = epoch().wrapping_add(1);
        assert!(gate.quick(ID, SESSION, &d).is_none() && gate.recent.is_none());
        gate.recent = Some(verified);
        gate.permit = Some(sample(true));
        gate.clear();
        assert!(gate.permit.is_none() && gate.quick(ID, SESSION, &d).is_none());
        assert_ne!(gate.revision, 0);
    }
    #[test]
    fn locked_mac_cannot_renew_or_drive_an_active_lease() {
        let mut gate = Gate::default();
        let claim = json!({"op":"claim","duck":ID,"session":SESSION,"gen":7,"data":{"confirm":true,"value":"kissqy-v377"}});
        let raw = serde_json::to_vec(&claim).unwrap();
        assert!(gate.check_input("drive").is_err());
        gate.permit = Some(sample(true));
        let (_, mut verified, _) = gate.sign_claim(SESSION, 7, &raw).unwrap();
        assert!(gate.sign_claim(SESSION, 7, &raw).is_err());
        verified.until = Instant::now();
        gate.recent = Some(verified);
        gate.expire();
        assert!(gate.recent.is_none());
        for op in ["drive", "walk", "action", "pulse"] {
            assert!(gate.check_input(op).is_ok());
        }
        gate.signed_epoch = Some(epoch().wrapping_sub(1));
        for op in ["drive", "walk", "action", "pulse"] {
            assert!(gate.check_input(op).is_err());
        }
        assert!(gate.check_input("stop").is_ok());
        assert!(gate.check_input("release").is_ok());
        gate.permit = Some(sample(true));
        gate.sign_claim(SESSION, 7, &raw).unwrap();
        assert!(gate.check_input("drive").is_ok());
        gate.clear();
        assert!(gate.check_input("pulse").is_err());
    }
    #[test]
    fn owner_check_cannot_be_repurposed_by_the_webview() {
        let mut claim = json!({"op":"claim","duck":ID,"session":SESSION,"gen":7,"data":{"confirm":true,"value":"kissqy-v377"}});
        let raw = serde_json::to_vec(&claim).unwrap();
        assert!(sample(true).sign(SESSION, 7, &raw).is_ok());
        assert!(sample(false).sign(SESSION, 7, &raw).is_err());
        let mut expired = sample(true);
        expired.deadline = Instant::now();
        assert!(expired.sign(SESSION, 7, &raw).is_err());
        for (key, value) in [
            ("op", json!("drive")),
            ("duck", json!("other")),
            ("gen", json!(8)),
            ("session", json!("x")),
            ("data", json!({"confirm":true})),
            ("data", json!({"confirm":false,"value":"kissqy-v377"})),
        ] {
            let old = claim[key].take();
            claim[key] = value;
            assert!(
                sample(true)
                    .sign(SESSION, 7, &serde_json::to_vec(&claim).unwrap())
                    .is_err()
            );
            claim[key] = old;
        }
    }
}
