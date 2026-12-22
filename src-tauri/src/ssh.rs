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
const ARCHIVE: &[u8] = include_bytes!("../../artifacts/duck-bridge-linux-arm64.gz");
const SUMS: &str = include_str!("../../artifacts/SHA256SUMS");
const TRANSFER: &str = include_str!("transfer.sh");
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
fn script(op: &str) -> Result<String> {
    if !OPS.contains(&op) {
        return Err("Unknown maintenance operation.".into());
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
        .replace("@IMAGE@", image)
        .replace("@ARCHIVE@", archive)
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
        if self.last.elapsed() > Duration::from_secs(175) {
            return Err("SSH session expired. Reconnect to check progress.".into());
        }
        let command = script(op)?;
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
            channel.eof().await.map_err(|_| INTERRUPTED)?;
            let mut exit = None;
            let mut diagnostics = Zeroizing::new(Vec::<u8>::new());
            let mut output = Zeroizing::new(Vec::<u8>::new());
            let mut line = 0;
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
                                b"verified" => event("verified"),
                                b"applying" => event("applying"),
                                _ => {}
                            }
                            line += n + 1;
                        }
                    }
                    ChannelMsg::ExtendedData { data, .. } => {
                        if diagnostics.len() < 1024 {
                            diagnostics.extend_from_slice(&data)
                        }
                    }
                    ChannelMsg::ExitStatus { exit_status } => exit = Some(exit_status),
                    _ => {}
                }
            }
            match exit {
                Some(0) => {}
                Some(77) => {
                    return Err(
                        "Installation permission denied. Check non-interactive sudo on the duck."
                            .into(),
                    );
                }
                Some(65) => {
                    return Err(
                        "Checksum mismatch. No package activated. Retry the transfer.".into(),
                    );
                }
                Some(68) => return Err("Expected Linux ARM64 on a ZERO 3W.".into()),
                None => return Err(INTERRUPTED.into()),
                _ => {
                    let msg = String::from_utf8_lossy(&diagnostics);
                    let why = if msg.contains("previous service restored") {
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
        assert!(script("repair; id").is_err());
        for op in OPS {
            assert!(!script(op).unwrap().contains("@ARCHIVE@"))
        }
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
            assert!(
                s.run("install", |_| {})
                    .await
                    .unwrap_err()
                    .contains(message)
            );
        }
        let mut desktop = open("desktop").await.unwrap();
        assert_eq!(desktop.run("probe", |_| {}).await.unwrap()["active"], false);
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
