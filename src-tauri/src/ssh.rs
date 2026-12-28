use russh::{ChannelMsg, Disconnect, client, keys::HashAlg, keys::PublicKeyOrCertificate};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    net::Ipv4Addr,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tokio::time::timeout;
use zeroize::{Zeroize, Zeroizing};

type Result<T> = std::result::Result<T, String>;
const UNREACHABLE: &str =
    "SSH unavailable. Check local network permission, the address and guest Wi-Fi isolation.";
const INTERRUPTED: &str =
    "Transfer interrupted. Reconnect and check the installed version before retrying.";
const CHANGED: &str = "Host identity changed. Verify the duck and its SSH fingerprint on site.";
// Keep one copy of the Bridge payload for both hashing and transmission.
static ARCHIVE: &[u8] = include_bytes!("../../artifacts/duck-bridge-linux-arm64.gz");
const SUMS: &str = include_str!("../../artifacts/SHA256SUMS");
const TRANSFER: &str = include_str!("transfer.sh");
const SUDO_PROMPT: &[u8] = b"[farm-sudo]";
const SUDO_DENIED: &str = "Installation permission denied. Check sudo access on the duck.";
const SUDO_FAILED: &str =
    "sudo authorization failed. Check the password and account permissions on the duck.";
const SUDO_REQUIRED: &str = "This operation requires a sudo password.";
const OPS: [&str; 8] = [
    "probe",
    "install",
    "repair",
    "upgrade",
    "rollback",
    "recover",
    "bind",
    "uninstall",
];
pub fn local(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local() || (cfg!(test) && ip.is_loopback())
}
pub fn parse(input: &str) -> Result<(String, Ipv4Addr)> {
    let (user, host) = input
        .trim()
        .split_once('@')
        .unwrap_or(("radxa", input.trim()));
    if user.is_empty()
        || user.len() > 32
        || user.starts_with('-')
        || !user
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        return Err("Check the SSH user name.".into());
    }
    let ip = host
        .parse::<Ipv4Addr>()
        .map_err(|_| "Enter a private IPv4 address or username@address.")?;
    if !local(ip) {
        return Err("Use a private LAN address.".into());
    }
    Ok((user.into(), ip))
}
struct Verify {
    expected: Option<String>,
    found: Arc<Mutex<Option<String>>>,
}
impl client::Handler for Verify {
    type Error = russh::Error;
    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
        if let Ok(mut slot) = self.found.lock() {
            *slot = Some(fingerprint.clone())
        }
        Ok(self.expected.as_ref() == Some(&fingerprint))
    }
}
pub struct Session {
    client: client::Handle<Verify>,
    pub ip: Ipv4Addr,
    last: Instant,
}
async fn handshake(
    ip: Ipv4Addr,
    port: u16,
    expected: Option<String>,
) -> Result<(String, Option<Session>)> {
    if !local(ip) || (!cfg!(test) && port != 22) {
        return Err(UNREACHABLE.into());
    }
    let found = Arc::new(Mutex::new(None));
    let server = Verify {
        expected: expected.clone(),
        found: found.clone(),
    };
    let config = client::Config {
        inactivity_timeout: Some(Duration::from_secs(180)),
        ..Default::default()
    };
    let negotiated = timeout(
        Duration::from_secs(8),
        client::connect(Arc::new(config), (ip, port), server),
    )
    .await
    .map_err(|_| UNREACHABLE)?;
    let fingerprint = found
        .lock()
        .map_err(|_| UNREACHABLE)?
        .clone()
        .ok_or(UNREACHABLE)?;
    if let Some(expected) = expected {
        if fingerprint != expected {
            return Err(CHANGED.into());
        }
        let client = negotiated.map_err(|_| UNREACHABLE)?;
        return Ok((
            fingerprint,
            Some(Session {
                client,
                ip,
                last: Instant::now(),
            }),
        ));
    }
    // The discovery handshake deliberately refuses authentication.
    Ok((fingerprint, None))
}
pub async fn fingerprint(ip: Ipv4Addr, port: u16) -> Result<String> {
    Ok(handshake(ip, port, None).await?.0)
}
fn script(op: &str, password: Option<&str>, operator: Option<&str>) -> Result<String> {
    if !OPS.contains(&op) {
        return Err("Unknown maintenance operation.".into());
    }
    if let Some(secret) = password {
        if op == "probe" {
            return Err("Preflight does not accept a sudo password.".into());
        }
        if secret.is_empty() || secret.len() > 512 || secret.contains(['\r', '\n', '\0']) {
            return Err("Enter a single-line sudo password of up to 512 bytes.".into());
        }
    }
    if let Some(public) = operator
        && (!matches!(op, "install" | "upgrade" | "repair")
            || public.len() != 64
            || !public.bytes().all(|v| v.is_ascii_hexdigit()))
    {
        return Err("Invalid Mac enrollment.".into());
    }
    static DIGEST: OnceLock<String> = OnceLock::new();
    let archive = DIGEST.get_or_init(|| hex::encode(Sha256::digest(ARCHIVE)));
    let mut sums = SUMS.lines().filter_map(|row| row.split_whitespace().next());
    let image = sums.next().ok_or("Rebuild the Bridge package.")?;
    if sums.next() != Some(archive)
        || image.len() != 64
        || !image.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err("Rebuild the Bridge package.".into());
    }
    Ok(TRANSFER
        .replace(
            "@PILOT@",
            operator.unwrap_or(
                if (cfg!(target_os = "ios") && matches!(op, "upgrade" | "repair"))
                    || (cfg!(target_os = "macos") && op == "upgrade")
                {
                    "preserve"
                } else {
                    ""
                },
            ),
        )
        .replace("@IMAGE@", image)
        .replace("@ARCHIVE@", archive)
        .replace("@SIZE@", &ARCHIVE.len().to_string())
        .replace(
            "@AUTH@",
            if password.is_some() {
                "password"
            } else {
                "noninteractive"
            },
        )
        .replace("@OP@", op))
}
impl Session {
    pub async fn login(
        ip: Ipv4Addr,
        port: u16,
        user: String,
        password: Zeroizing<String>,
        expected: String,
    ) -> Result<Self> {
        let mut s = handshake(ip, port, Some(expected))
            .await?
            .1
            .ok_or(UNREACHABLE)?;
        let auth = timeout(
            Duration::from_secs(12),
            s.client.authenticate_password(user, password.as_str()),
        )
        .await
        .map_err(|_| UNREACHABLE)?
        .map_err(|_| UNREACHABLE)?;
        if !auth.success() {
            return Err("SSH sign-in failed. Check the user and password.".into());
        }
        Ok(s)
    }
    pub async fn disconnect(&mut self) {
        let _ = self
            .client
            .disconnect(Disconnect::ByApplication, "Finished", "en")
            .await;
    }
    pub async fn run(&mut self, op: &str, event: impl Fn(&str)) -> Result<Value> {
        self.run_authorized(op, None, None, event).await
    }
    pub async fn run_authorized(
        &mut self,
        op: &str,
        mut sudo_password: Option<Zeroizing<String>>,
        operator: Option<&str>,
        event: impl Fn(&str),
    ) -> Result<Value> {
        if self.last.elapsed() > Duration::from_secs(175) {
            return Err("SSH session expired. Reconnect to check progress.".into());
        }
        let command = script(op, sudo_password.as_ref().map(|s| s.as_str()), operator)?;
        self.last = Instant::now();
        timeout(Duration::from_secs(110), async {
            let mut channel = self
                .client
                .channel_open_session()
                .await
                .map_err(|_| INTERRUPTED)?;
            channel.exec(true, command).await.map_err(|_| INTERRUPTED)?;
            event("upload");
            for (i, chunk) in ARCHIVE.chunks(128 * 1024).enumerate() {
                channel.data(chunk).await.map_err(|_| INTERRUPTED)?;
                event(&format!(
                    "upload-{}",
                    (((i + 1) * 128 * 1024 * 100) / ARCHIVE.len()).min(100)
                ));
            }
            if sudo_password.is_none() {
                channel.eof().await.map_err(|_| INTERRUPTED)?;
            }
            let mut exit = None;
            let mut diagnostics = Zeroizing::new(Vec::<u8>::new());
            let mut output = Zeroizing::new(Vec::<u8>::new());
            let mut line = 0;
            let mut verified = false;
            let mut applying = false;
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => {
                        if output.len() + data.len() > 16384 {
                            return Err("Unexpected installer response.".into());
                        }
                        output.extend_from_slice(&data);
                        while let Some(n) = output[line..].iter().position(|b| *b == b'\n') {
                            match &output[line..line + n] {
                                b"checking" => event("checking"),
                                b"verified" => {
                                    verified = true;
                                    event("verified")
                                }
                                b"applying" if verified => {
                                    applying = true;
                                    event("applying")
                                }
                                _ => {}
                            }
                            line += n + 1;
                        }
                    }
                    ChannelMsg::ExtendedData { data, .. } => {
                        let n = data.len().min(4096 - diagnostics.len());
                        diagnostics.extend_from_slice(&data[..n]);
                    }
                    ChannelMsg::ExitStatus { exit_status } => exit = Some(exit_status),
                    _ => {}
                }
                // stdout and stderr can arrive in either order or be split across
                // packets. Never send a secret to the archive, a probe or a retry.
                if applying
                    && diagnostics.ends_with(SUDO_PROMPT)
                    && let Some(secret) = sudo_password.take()
                {
                    event("authorizing");
                    channel
                        .data(secret.as_bytes())
                        .await
                        .map_err(|_| INTERRUPTED)?;
                    drop(secret);
                    channel.data(&b"\n"[..]).await.map_err(|_| INTERRUPTED)?;
                    channel.eof().await.map_err(|_| INTERRUPTED)?;
                    event("applying");
                }
            }
            match exit {
                Some(0) => {}
                Some(77) => return Err(SUDO_DENIED.into()),
                Some(65) => {
                    return Err(
                        "Checksum mismatch. No package activated. Retry the transfer.".into(),
                    );
                }
                Some(68) => return Err("Expected Linux ARM64 on a ZERO 3W.".into()),
                None => return Err(INTERRUPTED.into()),
                _ => {
                    let msg = String::from_utf8_lossy(&diagnostics);
                    let why = if msg.contains("sudo: a password is required") {
                        SUDO_REQUIRED
                    } else if msg.contains("not in the sudoers")
                        || msg.contains("is not allowed to execute")
                    {
                        SUDO_DENIED
                    } else if msg.contains("Sorry, try again")
                        || msg.contains("incorrect password")
                        || msg.contains("no password was provided")
                    {
                        SUDO_FAILED
                    } else if msg.contains("previous service restored") {
                        "Startup failed. Previous service restored."
                    } else if msg.contains("release original") {
                        "Release the active controller before maintenance."
                    } else if msg.contains("no verified rollback") {
                        "No verified rollback is available."
                    } else if msg.contains("another installation") {
                        "Another installation is running. Check again after it finishes."
                    } else if msg.contains("unrelated system") {
                        "Existing unrelated unit detected. No changes made."
                    } else if msg.contains("Permission denied") {
                        "Execution permission denied. Check sudo and temporary directory settings."
                    } else if msg.contains("sudo:") {
                        SUDO_DENIED
                    } else {
                        "Service status unconfirmed. Reconnect to check health or repair."
                    };
                    return Err(why.to_string());
                }
            }
            let mut result: Value = serde_json::from_slice(
                output
                    .split(|b| *b == b'\n')
                    .rev()
                    .find(|s| s.first() == Some(&b'{'))
                    .ok_or(INTERRUPTED)?,
            )
            .map_err(|_| INTERRUPTED)?;
            diagnostics.zeroize();
            if op != "bind"
                && let Some(obj) = result.as_object_mut()
            {
                obj.remove("credential");
            }
            Ok(result)
        })
        .await
        .map_err(|_| INTERRUPTED.to_string())?
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn upgrading_without_a_new_key_keeps_the_existing_mac_enrollment() {
        assert!(
            script("upgrade", None, None)
                .unwrap()
                .contains("--pilot=preserve")
        );
        for op in ["install", "repair"] {
            assert!(!script(op, None, None).unwrap().contains("--pilot=preserve"));
        }
    }
    #[test]
    fn bounded_inputs() {
        assert_eq!(parse("pi@192.168.2.4").unwrap().0, "pi");
        for bad in [
            "1.1.1.1",
            "root@host",
            "x;id@10.0.0.2",
            "-F@10.0.0.1",
            "10.1.1.1:8080",
            "10.0.0.1\ncat",
        ] {
            assert!(parse(bad).is_err())
        }
        assert!(script("repair; id", None, None).is_err());
        let public = "ab".repeat(32);
        assert!(script("probe", None, Some(&public)).is_err());
        assert!(script("install", None, Some(&"!'".repeat(32))).is_err());
        assert!(
            script("upgrade", None, Some(&public))
                .unwrap()
                .contains(&format!("--pilot={public}"))
        );
        for op in OPS {
            let command = script(op, None, None).unwrap();
            for marker in [
                "@ARCHIVE@",
                "@IMAGE@",
                "@OP@",
                "@SIZE@",
                "@AUTH@",
                "@PILOT@",
            ] {
                assert!(!command.contains(marker));
            }
        }
    }
    #[test]
    fn sudo_is_one_line_and_never_part_of_the_command() {
        for invalid in ["", "a\nb", "x\ry", "a\0b", &"x".repeat(513)] {
            assert!(script("install", Some(invalid), None).is_err());
        }
        assert!(script("probe", Some("never"), None).is_err());
        let secret = " secret with ' quotes $() and spaces ";
        let command = script("install", Some(secret), None).unwrap();
        assert!(!command.contains(secret));
        assert_eq!(command, script("install", Some("another"), None).unwrap());
        assert_ne!(command, script("install", None, None).unwrap());
    }
}

#[cfg(test)]
mod integration {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Child, Command, Stdio};
    struct Fixture(Child);
    impl Drop for Fixture {
        fn drop(&mut self) {
            self.0.stdin.take();
            let _ = self.0.wait();
        }
    }
    #[tokio::test]
    async fn real_ssh_transfer_and_recovery() {
        let mut child = Fixture(
            Command::new("../artifacts/ssh-fixture")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .expect("run bash scripts/peers.sh first"),
        );
        let mut rand = [0u8; 32];
        getrandom::fill(&mut rand).unwrap();
        let password = Zeroizing::new(hex::encode(rand));
        writeln!(child.0.stdin.as_mut().unwrap(), "{}", password.as_str()).unwrap();
        let mut out = BufReader::new(child.0.stdout.take().unwrap());
        let mut line = String::new();
        out.read_line(&mut line).unwrap();
        let port: u16 = line.trim().parse().unwrap();
        let ip = Ipv4Addr::LOCALHOST;
        let host = fingerprint(ip, port).await.unwrap();
        assert!(host.starts_with("SHA256:"));
        assert!(
            Session::login(
                ip,
                port,
                "test".into(),
                Zeroizing::new("wrong".into()),
                host.clone()
            )
            .await
            .is_err()
        );
        let open =
            |user: &str| Session::login(ip, port, user.to_string(), password.clone(), host.clone());
        for (user, message) in [
            ("denied", "permission denied"),
            ("corrupt", "Checksum mismatch"),
            ("interrupt", "interrupted"),
        ] {
            let mut s = open(user).await.unwrap();
            let error = s.run("install", |_| {}).await.unwrap_err();
            assert!(error.contains(message), "{user} fixture returned {error}");
        }
        let mut desktop = open("desktop").await.unwrap();
        assert_eq!(desktop.run("probe", |_| {}).await.unwrap()["active"], false);
        let sudo = || Some(Zeroizing::new(format!(" sudo {} $' ", password.as_str())));
        let mut limited = open("sudo").await.unwrap();
        let probe = limited.run("probe", |_| {}).await.unwrap();
        assert_eq!(probe["privileged"], false);
        assert_eq!(probe["sudoAvailable"], true);
        assert_eq!(
            limited
                .run_authorized("install", Some(password.clone()), None, |_| {})
                .await
                .unwrap_err(),
            SUDO_FAILED
        );
        assert_eq!(
            open("sudo-denied")
                .await
                .unwrap()
                .run_authorized("install", sudo(), None, |_| {})
                .await
                .unwrap_err(),
            SUDO_DENIED
        );
        assert_eq!(limited.run("probe", |_| {}).await.unwrap()["active"], false);
        for op in ["install", "bind"] {
            let authorizations = std::cell::Cell::new(0);
            let reply = limited
                .run_authorized(op, sudo(), None, |e| {
                    if e == "authorizing" {
                        authorizations.set(authorizations.get() + 1)
                    }
                })
                .await
                .unwrap();
            assert_eq!(authorizations.get(), 1);
            assert_eq!(reply.get("credential").is_some(), op == "bind");
        }
        limited.disconnect().await;
        desktop.run("uninstall", |_| {}).await.unwrap();
        let mut results = Vec::new();
        desktop
            .run("install", |e| {
                if !e.starts_with("upload-") {
                    println!("desktop / {e}")
                }
            })
            .await
            .unwrap();
        let bound = desktop.run("bind", |_| {}).await.unwrap();
        assert_eq!(bound["id"].as_str().unwrap().len(), 32);
        let mut other = open("mobile").await.unwrap();
        assert_eq!(other.run("probe", |_| {}).await.unwrap()["active"], true);
        assert_eq!(
            other.run("install", |_| {}).await.unwrap()["message"],
            "Already installed"
        );
        assert!(
            open("fail-start")
                .await
                .unwrap()
                .run("upgrade", |_| {})
                .await
                .unwrap_err()
                .contains("Previous service restored")
        );
        for op in ["upgrade", "rollback", "repair", "recover"] {
            results.push(other.run(op, |_| {}).await.unwrap())
        }
        let second = other.run("bind", |_| {}).await.unwrap();
        assert_eq!(bound["id"], second["id"]);
        assert!(bound["credential"] != second["credential"]);
        other.run("uninstall", |_| {}).await.unwrap();
        assert_eq!(other.run("probe", |_| {}).await.unwrap()["active"], false);
        assert!(other.run("bind", |_| {}).await.is_err());
        assert!(
            open("interrupt")
                .await
                .unwrap()
                .run("install", |_| {})
                .await
                .is_err()
        );
        other.run("install", |_| {}).await.unwrap();
        let fresh = other.run("bind", |_| {}).await.unwrap();
        assert_ne!(fresh["id"], bound["id"]);
        other.run("uninstall", |_| {}).await.unwrap();
        desktop.disconnect().await;
        other.disconnect().await;
        writeln!(child.0.stdin.as_mut().unwrap(), "rotate").unwrap();
        line.clear();
        out.read_line(&mut line).unwrap();
        assert_eq!(line.trim(), "rotated");
        assert_ne!(fingerprint(ip, port).await.unwrap(), host);
        assert!(matches!(open("mobile").await,Err(e) if e==CHANGED));
        writeln!(child.0.stdin.as_mut().unwrap(), "finish").unwrap();
        assert!(child.0.wait().unwrap().success());
        assert_eq!(results.len(), 4);
    }
}
