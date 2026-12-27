//! Process-local Mac pairing records only. SSH passwords, SSH host checks and
//! the on-site signing key never enter this cache.
use super::{Access, DENIED};
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
};

static SESSION: LazyLock<Session> = LazyLock::new(Session::default);
type Result<T> = std::result::Result<T, String>;

enum Entry {
    Ready(Access),
    Paused,
}

#[derive(Default)]
struct State {
    generation: u64,
    suspended: u8,
    entries: HashMap<String, Entry>,
}

#[derive(Default)]
struct Session {
    state: Mutex<State>,
    // One system prompt at a time. A lock/sleep notification must never
    // wait for the user's answer, so state is not held around Keychain I/O.
    io: Mutex<()>,
}

impl Session {
    fn event(&self, reason: u8, suspend: bool) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !suspend {
            state.suspended &= !reason;
            return;
        }
        state.suspended |= reason;
        state.generation = state.generation.wrapping_add(1);
        state
            .entries
            .retain(|_, entry| matches!(entry, Entry::Paused));
    }

    fn retry(&self, key: &str) -> Result<()> {
        let mut state = self.state.lock().map_err(|_| DENIED)?;
        if matches!(state.entries.get(key), Some(Entry::Paused)) {
            state.entries.remove(key);
        }
        Ok(())
    }

    fn cached(&self, key: &str) -> Result<Option<Access>> {
        let state = self.state.lock().map_err(|_| DENIED)?;
        match state.entries.get(key) {
            Some(Entry::Ready(access)) => Ok(Some(access.clone())),
            Some(Entry::Paused) => Err(DENIED.into()),
            None => Ok(None),
        }
    }

    fn read(&self, key: &str, load: impl FnOnce() -> Result<Access>) -> Result<Access> {
        let _io = self.io.lock().map_err(|_| DENIED)?;
        if let Some(value) = self.cached(key)? {
            return Ok(value);
        }
        let generation = {
            let state = self.state.lock().map_err(|_| DENIED)?;
            if state.suspended != 0 {
                return Err(DENIED.into());
            }
            state.generation
        };
        let result = load();
        let mut state = self.state.lock().map_err(|_| DENIED)?;
        if generation != state.generation || result.as_ref().is_err_and(|err| err == DENIED) {
            state.entries.insert(key.into(), Entry::Paused);
            return Err(DENIED.into());
        }
        let value = result?;
        state
            .entries
            .insert(key.into(), Entry::Ready(value.clone()));
        Ok(value)
    }

    fn write(
        &self,
        key: &str,
        value: Option<Access>,
        refresh: bool,
        persist: impl FnOnce(Option<&Access>) -> Result<()>,
    ) -> Result<()> {
        let _io = self.io.lock().map_err(|_| DENIED)?;
        let generation = {
            let mut state = self.state.lock().map_err(|_| DENIED)?;
            // A confirmed replacement can supersede a denial. A background
            // revocation must wait for an explicit retry before deleting.
            if state.suspended != 0
                || (value.is_none() && matches!(state.entries.get(key), Some(Entry::Paused)))
            {
                return Err(DENIED.into());
            }
            if refresh {
                // A late LAN discovery or guest status response cannot
                // restore a deleted pairing or overwrite a newer grant.
                match (state.entries.get(key), &value) {
                    (Some(Entry::Ready(old)), Some(new)) if old.credential == new.credential => {}
                    _ => return Ok(()),
                }
            }
            state.entries.remove(key);
            state.generation
        };
        let result = persist(value.as_ref());
        let mut state = self.state.lock().map_err(|_| DENIED)?;
        if result.is_err() {
            state.entries.insert(key.into(), Entry::Paused);
        } else if let Some(v) = value
            && state.generation == generation
        {
            state.entries.insert(key.into(), Entry::Ready(v));
        }
        result
    }
}

pub(super) async fn load(app: &tauri::AppHandle, key: &str) -> Result<Access> {
    if let Some(v) = SESSION.cached(key)? {
        return Ok(v);
    }
    let (app, key) = (app.clone(), key.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        SESSION.read(&key, || Access::load_record(&app, &key))
    })
    .await
    .map_err(|_| DENIED)?
}

pub(super) async fn save(
    app: &tauri::AppHandle,
    key: &str,
    value: Option<Access>,
    refresh: bool,
) -> Result<()> {
    let (app, key) = (app.clone(), key.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        SESSION.write(&key, value, refresh, |record| {
            Access::save_record(&app, &key, record)
        })
    })
    .await
    .map_err(|_| DENIED)?
}

pub(super) fn retry(key: &str) -> Result<()> {
    SESSION.retry(key)
}

pub(crate) extern "C" fn event(reason: u8, suspend: bool) {
    SESSION.event(reason, suspend)
}

#[cfg(test)]
mod tests {
    use super::{Access, DENIED, Session};
    use std::sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    };

    const BRIDGE: &str = "bridge-test";
    const SANDBOX: &str = "sandbox-test";

    fn record(grant: u8, host: u8) -> Access {
        Access {
            credential: format!("fixture-{grant}"),
            root: String::new(),
            ip: Some([192, 0, 2, host].into()),
        }
    }

    fn assert_paused(session: &Session, key: &str) {
        let result = session.read(key, || panic!("unexpected background retry"));
        assert!(result.is_err_and(|err| err == DENIED));
    }

    #[test]
    fn concurrent_reads_share_success_or_denial() {
        for denied in [false, true] {
            let session = Session::default();
            let calls = AtomicUsize::new(0);
            let start = Barrier::new(8);
            std::thread::scope(|scope| {
                for _ in 0..8 {
                    scope.spawn(|| {
                        start.wait();
                        let result = session.read(BRIDGE, || {
                            calls.fetch_add(1, Ordering::Relaxed);
                            if denied {
                                Err(DENIED.into())
                            } else {
                                Ok(record(1, 10))
                            }
                        });
                        if denied {
                            assert!(result.is_err_and(|err| err == DENIED));
                        } else {
                            assert_eq!(result.unwrap().ip, record(1, 10).ip);
                        }
                    });
                }
            });
            assert_eq!(calls.load(Ordering::Relaxed), 1);
        }
    }

    #[test]
    fn explicit_retry_only_resumes_the_requested_pairing() {
        let session = Session::default();
        for key in [BRIDGE, SANDBOX] {
            assert!(session.read(key, || Err(DENIED.into())).is_err());
        }
        session.retry(BRIDGE).unwrap();
        session.read(BRIDGE, || Ok(record(1, 10))).unwrap();
        session.retry(BRIDGE).unwrap();
        assert!(session.cached(BRIDGE).unwrap().is_some());
        assert_paused(&session, SANDBOX);
        session.event(1, true);
        session.event(1, false);
        assert!(session.cached(BRIDGE).unwrap().is_none());
        assert_paused(&session, SANDBOX);
    }

    #[test]
    fn waking_the_display_does_not_unlock_or_retry_the_keychain() {
        let session = Session::default();
        session.read(BRIDGE, || Ok(record(1, 10))).unwrap();
        session.event(1, true);
        session.event(2, true);
        session.event(1, false);
        assert_paused(&session, BRIDGE);
        assert!(
            session
                .write(BRIDGE, None, false, |_| panic!("delete while locked"))
                .is_err()
        );
        session.event(2, false);
        session.read(BRIDGE, || Ok(record(2, 10))).unwrap();
        assert!(session.read(SANDBOX, || Err(DENIED.into())).is_err());
        assert!(
            session
                .write(SANDBOX, None, false, |_| panic!("delete after denial"))
                .is_err()
        );
        session.retry(SANDBOX).unwrap();
        session.write(SANDBOX, None, false, |_| Ok(())).unwrap();
    }

    #[test]
    fn lock_during_read_discards_the_reply_and_pauses_retries() {
        let session = Session::default();
        let result = session.read(BRIDGE, || {
            // Simulate a lock notification while the system prompt is open.
            assert!(session.state.try_lock().is_ok());
            session.event(1, true);
            session.event(1, false);
            Ok(record(1, 10))
        });
        assert!(result.is_err_and(|err| err == DENIED));
        assert_paused(&session, BRIDGE);
        session.retry(BRIDGE).unwrap();
        let fresh = session.read(BRIDGE, || Ok(record(2, 20))).unwrap();
        assert_eq!(fresh.ip, record(2, 20).ip);
    }

    #[test]
    fn lock_during_write_prevents_repopulating_the_cache() {
        let session = Session::default();
        session.read(BRIDGE, || Ok(record(1, 10))).unwrap();
        session
            .write(BRIDGE, Some(record(2, 20)), false, |_| {
                assert!(session.state.try_lock().is_ok());
                assert!(session.cached(BRIDGE)?.is_none());
                session.event(1, true);
                session.event(1, false);
                Ok(())
            })
            .unwrap();
        assert!(session.cached(BRIDGE).unwrap().is_none());
    }

    #[test]
    fn failed_replacement_or_deletion_never_serves_the_old_grant() {
        for value in [Some(record(2, 20)), None] {
            let session = Session::default();
            let old = session.read(BRIDGE, || Ok(record(1, 10))).unwrap();
            assert!(
                session
                    .write(BRIDGE, value, false, |_| Err(DENIED.into()))
                    .is_err()
            );
            session
                .write(BRIDGE, Some(old), true, |_| panic!("refresh while paused"))
                .unwrap();
            assert_paused(&session, BRIDGE);
        }
    }

    #[test]
    fn late_refresh_cannot_replace_a_new_pairing_or_restore_a_deleted_one() {
        let session = Session::default();
        session.read(BRIDGE, || Ok(record(1, 10))).unwrap();
        session
            .write(BRIDGE, Some(record(1, 11)), true, |_| Ok(()))
            .unwrap();
        assert_eq!(
            session.cached(BRIDGE).unwrap().unwrap().ip,
            record(1, 11).ip
        );

        session
            .write(BRIDGE, Some(record(2, 20)), false, |_| Ok(()))
            .unwrap();
        session
            .write(BRIDGE, Some(record(1, 12)), true, |_| {
                panic!("stale grant persisted")
            })
            .unwrap();
        assert_eq!(
            session.cached(BRIDGE).unwrap().unwrap().ip,
            record(2, 20).ip
        );

        session
            .write(BRIDGE, None, false, |value| {
                assert!(value.is_none());
                Ok(())
            })
            .unwrap();
        session
            .write(BRIDGE, Some(record(2, 21)), true, |_| {
                panic!("deleted grant restored")
            })
            .unwrap();
        assert!(session.cached(BRIDGE).unwrap().is_none());
    }
}
