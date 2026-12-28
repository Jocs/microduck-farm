import UIKit
// The Tauri mobile entry point exported by the bundled Rust static library.
@_silgen_name("start_app") func startApp()

#if targetEnvironment(simulator)
// Exercise the real presenter in the simulator without a duck, signing key,
// permission gate or control channel. The dialog result is discarded.
@_silgen_name("farm_verify_owner")
private func previewOwnerCheck(_ id: UnsafePointer<CChar>) -> Int32
@_silgen_name("farm_confirm_pilot")
private func previewConfirmation(_ id: UnsafePointer<CChar>, _ scope: Int32, _ quick: Int32) -> Int32
if CommandLine.arguments.contains("--preview-control-dialog") {
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
        if CommandLine.arguments.contains("--delay-control-window") {
            // Simulate the system sheet finishing before the window is visible.
            _ = NotificationCenter.default.addObserver(
                forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
            ) { _ in
                for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
                    for window in scene.windows where !window.isHidden && window.alpha == 1 {
                        window.alpha = 0
                        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { window.alpha = 1 }
                    }
                }
            }
        }
        DispatchQueue.global().async {
            if CommandLine.arguments.contains("--preview-face-id") {
                let check = "000000".withCString { previewOwnerCheck($0) }
                NSLog("Simulator owner check result %d", check)
                guard check == 1 else { return }
            }
            _ = "000000".withCString { previewConfirmation($0, 3, 0) }
        }
    }
}
#endif
startApp()
