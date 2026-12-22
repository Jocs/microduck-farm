//! macOS integration test of dist-native in an ephemeral Tauri WKWebView.
//! Run this example separately. No test script or privileged command is in the shipped app.
#[cfg(target_os = "macos")]
fn main() {
    use std::{
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .setup(|app| {
            let view = WebviewWindowBuilder::new(app, "sandbox-check", WebviewUrl::default())
                .title("MicroDuck Farm · isolated sandbox test")
                .inner_size(1320.0, 850.0)
                .incognito(true)
                .focused(false)
                .build()?;
            thread::spawn(move || {
                let mut step = 0;
                let mut deadline = Instant::now() + Duration::from_secs(22);
                loop {
                    if Instant::now() > deadline {
                        eprintln!("Timed out at sandbox step {step}");
                        std::process::exit(1);
                    }
                    let (tx, rx) = mpsc::channel();
                    let script = format!("({})({step})", include_str!("sandbox.js"));
                    if view
                        .eval_with_callback(script, move |data| {
                            let _ = tx.send(data);
                        })
                        .is_err()
                    {
                        eprintln!("Could not execute the integration test in the local webview");
                        std::process::exit(1);
                    }
                    let result = rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
                    let msg: String = serde_json::from_str(&result).unwrap_or_default();
                    if msg == "done" {
                        view.app_handle().exit(0);
                        return;
                    }
                    if msg.starts_with("ok ") {
                        println!("{msg}");
                        step += 1;
                        deadline = Instant::now() + Duration::from_secs(22);
                    }
                    thread::sleep(Duration::from_millis(90));
                }
            });
            Ok(())
        })
        .run(context)
        .expect("Failed to run sandbox checks");
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("This integration test requires macOS and WKWebView.");
    std::process::exit(1);
}
