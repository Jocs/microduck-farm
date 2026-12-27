use super::*;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

fn status() -> Value {
    json!({
        "input_mode": null, "online": true, "firmware": "65d6914-feetech-ft6-control.141",
        "mode": "motion", "phase": "control", "servo_online": 15, "servo_total": 15,
        "servo_sample_fresh": true, "servo_sample_age_ms": 15, "imu_ready": true,
        "battery_v": 7.3, "hottest_servo_c": 41, "controlled": false, "physical_gamepad": false,
        "behavior_motion": {"active":"none","homed":false,"policy_enabled":false,"mode":"motion","phase":"control"}
    })
}

#[test]
fn missing_mode_and_active_or_incomplete_feedback_do_not_qualify() {
    let mut missing = status();
    assert!(idle(&missing));
    missing.as_object_mut().unwrap().remove("input_mode");
    assert!(!idle(&missing));
    for (path, value) in [
        ("/input_mode", json!("")),
        ("/input_mode", json!("head")),
        ("/input_mode", json!("drive")),
        ("/input_mode", json!("unsupported")),
        ("/battery_v", json!(6.9)),
        ("/hottest_servo_c", json!(60)),
        ("/servo_online", json!(14)),
        ("/servo_sample_fresh", json!(false)),
        ("/controlled", json!(true)),
        ("/physical_gamepad", json!(true)),
        ("/physical_gamepad", Value::Null),
        ("/behavior_motion/active", json!("laser")),
        ("/behavior_motion/policy_enabled", json!(true)),
        ("/behavior_motion/homed", Value::Null),
    ] {
        let mut raw = status();
        *raw.pointer_mut(path).unwrap() = value;
        assert!(!idle(&raw), "{path}");
    }
}

// Fresh, loopback-only HTTP origin. Each request must match the expected
// method, route, headers and complete body, including the absence of input.
async fn serve(listener: TcpListener, raw: Value, count: usize, receipt: Value) {
    let port = listener.local_addr().unwrap().port();
    let session = format!(
        "microduck_session=2050000000.{}.{}",
        "a".repeat(32),
        "b".repeat(64)
    );
    for (i, (route, body)) in [
        (
            "GET /api/mobile/health",
            json!({"ready":true,"version":"1.0.377"}),
        ),
        (
            "GET /api/mobile/hello",
            json!({"port":port,"addresses":["127.0.0.1"]}),
        ),
        ("GET /api/mobile/status", raw),
        ("POST /api/mobile/control", receipt),
    ]
    .into_iter()
    .take(count)
    .enumerate()
    {
        let (socket, addr) = listener.accept().await.unwrap();
        assert!(addr.ip().is_loopback());
        let mut socket = BufReader::new(socket);
        let mut line = String::new();
        socket.read_line(&mut line).await.unwrap();
        assert_eq!(line, format!("{route} HTTP/1.1\r\n"));
        let mut len = 0;
        let mut cookies = vec![];
        loop {
            line.clear();
            assert!(socket.read_line(&mut line).await.unwrap() > 0);
            if line == "\r\n" {
                break;
            }
            let (name, value) = line.trim().split_once(": ").unwrap();
            match name.to_ascii_lowercase().as_str() {
                "content-length" => len = value.parse::<usize>().unwrap(),
                "cookie" => cookies.push(value.to_owned()),
                "host" => assert_eq!(value, format!("127.0.0.1:{port}")),
                "content-type" => assert_eq!(value, "application/json"),
                "accept" => (),
                _ => panic!("unexpected header: {name}"),
            }
        }
        if i >= 2 {
            assert_eq!(cookies, std::slice::from_ref(&session));
        } else {
            assert!(cookies.is_empty());
        }
        if i == 3 {
            let mut bytes = vec![0; len];
            socket.read_exact(&mut bytes).await.unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            let client = body["client"].as_str().unwrap();
            assert_eq!(hex::decode(client).unwrap().len(), 16);
            assert_eq!(body, json!({"action":"connect","client":client,"seq":1}));
        } else {
            assert_eq!(len, 0);
        }
        let cookie = if i == 1 {
            format!("Set-Cookie: {session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=7776000\r\n")
        } else {
            String::new()
        };
        let body = body.to_string();
        let reply = format!(
            "HTTP/1.1 200 OK\r\n{cookie}Connection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        socket.get_mut().write_all(reply.as_bytes()).await.unwrap();
    }
}

async fn round_trip(raw: Value, count: usize, receipt: Value) -> Result<bool> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(serve(listener, raw, count, receipt));
    let result = match inspect(Ipv4Addr::LOCALHOST, port).await {
        Ok(Some(pending)) => pending.connect().await.map(|_| true),
        Ok(None) => Ok(false),
        Err(err) => Err(err),
    };
    tokio::time::timeout(Duration::from_secs(2), server)
        .await
        .unwrap()
        .unwrap();
    result
}

#[tokio::test]
async fn only_idle_uninitialized_listener_gets_one_connect() {
    let receipt = json!({"accepted":true, "available":true, "input_mode":"drive",
        "owner":null, "input_active":false, "real_connected":false});
    assert!(round_trip(status(), 4, receipt.clone()).await.unwrap());
    let mut busy = receipt;
    busy["owner"] = json!("other");
    assert!(round_trip(status(), 4, busy).await.is_err());
    let mut raw = status();
    raw["input_mode"] = json!("drive");
    assert!(!round_trip(raw, 3, Value::Null).await.unwrap());
    let mut stale = status();
    stale["servo_sample_age_ms"] = json!(1001);
    assert!(round_trip(stale, 3, Value::Null).await.is_err());
}

#[tokio::test]
async fn cannot_follow_redirects_or_target_public_addresses() {
    assert!(inspect(Ipv4Addr::new(203, 0, 113, 42), 8091).await.is_err());
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut bytes = [0; 512];
        assert!(socket.read(&mut bytes).await.unwrap() > 0);
        socket.write_all(b"HTTP/1.1 302 Found\r\nLocation: /redirected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        drop(socket);
        assert!(
            tokio::time::timeout(Duration::from_millis(200), listener.accept())
                .await
                .is_err()
        );
    });
    assert!(inspect(Ipv4Addr::LOCALHOST, port).await.is_err());
    server.await.unwrap();
}

#[tokio::test]
async fn cancelling_drops_the_pending_check_without_queuing_a_second() {
    let check = Check::default();
    let (started, ready) = tokio::sync::oneshot::channel();
    let (result, ()) = tokio::join!(
        check.run(async {
            started.send(()).unwrap();
            std::future::pending().await
        }),
        async {
            ready.await.unwrap();
            assert!(check.run(async { Ok(()) }).await.is_err());
            check.cancel();
        }
    );
    assert!(result.is_err());
    assert!(check.run(async { Ok(()) }).await.is_ok());
}
