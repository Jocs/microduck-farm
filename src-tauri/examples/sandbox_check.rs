//! macOS integration test of dist-native in an ephemeral Tauri WKWebView.
//! Run this example separately. No test script or privileged command is in the shipped app.
#[cfg(target_os = "macos")]
fn main() {
    use std::{
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };
    use tauri::{Manager, TitleBarStyle, WebviewWindowBuilder};

    let mut context = tauri::generate_context!();
    // Use the production window geometry without automatically creating a
    // second window or installing the device command handlers.
    let mut window = std::mem::take(&mut context.config_mut().app.windows)
        .into_iter()
        .find(|w| w.label == "main")
        .expect("Missing main window configuration");
    farm_native::configure_mac_window(&mut window);
    assert!(window.decorations && window.hidden_title);
    assert_eq!(window.title_bar_style, TitleBarStyle::Overlay);
    assert_eq!(
        window.traffic_light_position.as_ref().map(|p| (p.x, p.y)),
        Some((12.0, 12.0))
    );
    window.label = "sandbox-check".into();
    tauri::Builder::default()
        .append_invoke_initialization_script("\nwindow.__FARM_MACOS__ = true;\n")
        .setup(move |app| {
            let view = WebviewWindowBuilder::from_config(app, &window)?
                .title("MicroDuck Farm · isolated sandbox test")
                .incognito(true)
                .initialization_script("localStorage.setItem('farm.language', 'en');")
                .focused(false)
                .build()?;
            assert!(view.is_decorated()?);
            assert_eq!(view.inner_size()?.height, view.outer_size()?.height);
            thread::spawn(move || {
                let mut step = 0;
                let mut deadline = Instant::now() + Duration::from_secs(22);
                loop {
                    if Instant::now() > deadline {
                        eprintln!("Timed out at sandbox step {step}");
                        std::process::exit(1);
                    }
                    let (tx, rx) = mpsc::channel();
                    let script = format!(
                        "({})({step})",
                        include_str!("../../.work/native-sandbox.js")
                    );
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
