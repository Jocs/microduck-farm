<p align="center">
  <img src="public/favicon.svg" width="76" alt="MicroDuck Farm logo">
</p>

<h1 align="center">MicroDuck Farm</h1>

<p align="center">
  <a href="https://microduckfarm.dev/">Website</a> ·
  <a href="https://microduckfarm.dev/#demo">Demo</a> ·
  <a href="https://microduckfarm.dev/#share">Play together</a> ·
  <a href="https://microduckfarm.dev/#faq">FAQ</a> ·
  <a href="https://microduckfarm.dev/app/demo">Console</a> ·
  <a href="https://microduckfarm.dev/docs">Docs</a>
</p>

<p align="center">Drive a simulated robot duck, see through its eyes, and hand control to a friend.</p>

<p align="center">
  <a href="https://microduckfarm.dev/#play">
    <picture>
      <source media="(max-width: 700px)" srcset="docs/readme/missions-narrow.webp">
      <img src="docs/readme/missions.webp" width="100%" alt="Pip and Echo sing a duet above the Auto soccer, Laser chase, and Explore missions.">
    </picture>
  </a>
</p>

MicroDuck Farm is an independent community project for managing MicroDuck robots from a desktop or phone. Meet Pip, Echo, and Dot in the browser demo. Each simulated duck has its own camera view, joint positions, and connection status. No robot, account, installation, or camera permission required.

<p align="center">
  <a href="https://microduckfarm.dev/app/demo">
    <img src="docs/readme/devices.webp" width="100%" alt="Pip’s desktop console with a simulated camera feed, 3D pose, and driving controls alongside the mobile homepage">
  </a>
</p>

- **Drive from the cockpit.** Use the keyboard or twin touch controls. Watch the 3D duck turn its head as you line up a shot in the camera view.
- **Play a round of [auto soccer](https://microduckfarm.dev/app/demo?panel=football).** Place the ball and watch Pip find it, pick a foot, and shoot. Try [exploration](https://microduckfarm.dev/app/demo?panel=explore) or [laser tracking](https://microduckfarm.dev/app/demo?panel=laser) next.
- **Start a [chorus](https://microduckfarm.dev/app/demo?panel=chorus).** Get Pip and Echo ready, enable audio, and listen to them sing together.
- **Share one duck.** Pair another browser, approve a handoff, and revoke access without sharing the rest of your farm.
- **Test a failure.** Simulate network loss or low voltage in **Simulator lab**. Watch the duck release control, then select **Recover** to return to view-only mode.

<p align="center">
  <picture>
    <source media="(max-width: 700px)" srcset="docs/readme/phones-narrow.webp">
    <img src="docs/readme/phones.webp" width="100%" alt="Mobile console views showing touch controls, autonomous soccer, joint readings, and Pip and Echo singing together">
  </picture>
</p>

> [!IMPORTANT]
> The browser demo uses simulated ducks. Hardware is read-only by default. Bridge 0.3.0 supports optional [on-site control from a Mac](docs/LOCAL-CONTROL.md) for one V377 firmware build. Each session needs the operator's approval on that Mac. An operator verified walking, strafing and turning on [one duck with 0.2.1](docs/HARDWARE.md). The operator also confirmed camera preview and rotation. The 0.3.0 gamepad actions and joint calibration still need on-site verification. **STOP** releases Farm input. Braking time and distance remain unmeasured. Always confirm the duck is stationary on site.

## Getting Started

### Try the browser demo

1. Open the [target practice demo](https://microduckfarm.dev/#demo), select **Pip**, and click **Take control**.
2. Tap the purple ball or use the arrow keys to bring it into the crosshairs. Select **Center head** to reset your view.
3. Open **Full demo console**, choose **Take control**, check the confirmation box, and select **Confirm control**.
4. Focus the driving area. Use **WASD** to move, **Q/E** to turn, and the **arrow keys** to aim. On a phone, rotate to landscape and use the two joysticks. Press **STOP** to end the drive.

**Reset demo** restores the sandbox. **Exit demo** returns to [your device list](https://microduckfarm.dev/app), which starts empty in a new browser.

### Hand control to another device

1. On the first device, open **Device settings** for Pip and select **Generate pairing code**. The private link and eight-digit code share one use and expire after five minutes.
2. On a second device or in a private browser window, open [Add a simulated duck](https://microduckfarm.dev/app/add?demo=1). Select **Use a demo code**, enter the code, and choose **Check invitation** → **Request access**.
3. On the first device, verify the requester’s short ID and select **Approve**. Return to **Control** and take control of Pip.
4. On the second device, choose **Request control**, check the confirmation box, and select **Send request**. On the first device, select **Stop & hand over**.

An approved device keeps access until you revoke it in **Device settings**. Taking back control leaves its access in place. Keep pairing codes and invitation links out of logs, screenshots, and issue reports.

## Roadmap

Support for AI agents through the Model Context Protocol (MCP) is planned for a future release.

## Development

### Run locally

Use Node.js 22.22.3 and pnpm 12.16.1 to match [CI](.github/workflows/verify.yml). Run these commands from the repository root. Local development requires no Cloudflare login.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [Vite on port 5173](http://127.0.0.1:5173/) for live edits. It proxies API and WebSocket requests to the [local Worker on port 8787](http://127.0.0.1:8787/). Use the Worker to check prerendered routes, caching, and security headers.

### Repository layout

| Path | Purpose |
| --- | --- |
| [src/web/](src/web/) | React website, console, 3D views, and WebRTC client |
| [src/core/](src/core/) | Device state, control leases, protocol, and simulated behaviors |
| [src/worker/](src/worker/) | Cloudflare Worker and Durable Objects for pairing and signaling |
| [src/simulator/](src/simulator/) | Standalone simulated ducks with synthetic video |
| [bridge/](bridge/) | Go device service, watchdog, firmware probes and optional on-site controls |
| [src-tauri/](src-tauri/) | Desktop and mobile clients, local discovery, SSH setup, and credential storage |

### Run a standalone duck

To test WebRTC pairing and video outside the built-in demo, install Go 1.27.5 and FFmpeg with libvpx. Start each command in a separate terminal, in order. If `pnpm dev` is already running, skip the first command.

```sh
pnpm preview         # Start the local Worker with the built site
pnpm sim Pip         # Start Pip and its watchdog
pnpm sim:manage Pip  # Print the local approval page URL
```

Generate an invitation on the approval page. In another browser, open [local pairing](http://127.0.0.1:8787/app/add), enter the code in the default field, and request access. Return to the approval page to accept. **Use a demo code** is only for the built-in sandbox.

Each name reuses its private identity in `.work/sim/`. Use a different name such as `Echo` for a second process.

### Build and test

```sh
pnpm lint             # Lint with Biome
pnpm typecheck        # Check TypeScript
pnpm test             # Run unit tests
pnpm build            # Verify notices, bundle, and prerender the site
pnpm deploy:dry       # Check both Worker configurations without deploying
```

For browser tests, install Go and FFmpeg as above and keep `pnpm dev` running in another terminal. Browser tests can update tracked screenshots in [docs/evidence/](docs/evidence/). Review changes before committing.

```sh
pnpm exec playwright install chromium webkit
pnpm build:peers
pnpm test:e2e
```

#### Quick demo check

With dependencies and Playwright browsers installed, run the target practice flow against the public site without starting a local server.

```sh
FARM_ORIGIN=https://microduckfarm.dev FARM_REPORT=.work/quick-demo.json \
  pnpm exec playwright test --grep 'poster to Pip' --output=.work/quick-demo
```

<details>
<summary>Local acceptance tests and reproducible builds</summary>

The acceptance suite starts isolated services on loopback. It also requires Python 3.11+ and the Go and browser tools above. On macOS, install Rust 1.100.1 with rustfmt and Clippy, Xcode, and XcodeGen. Set `FARM_HOST_RUST=1` on Linux to include Rust checks when the system libraries are available.

```sh
FARM_QUICK=1 pnpm test:all   # Run the pull request checks
pnpm test:all                # Include a clean build, 30-minute soak, and available native builds
pnpm test:manager            # Test standalone pairing, video, driving, stopping, and revocation
pnpm run test:rebuild        # Compare build outputs from the working tree and Git index
```

See the [test report](docs/TESTS.md) and [measurements](docs/RESULTS.md) for the environments and scenarios covered.

</details>

### Native clients and Duck Bridge

Build native clients locally with Go, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), and the SDK for your target. Each client bundles the web UI and the Linux ARM64 bridge. Public installers are not yet available.

For first setup, choose **Connect nearby**, enter the duck’s SSH username and private IPv4 address, verify the host fingerprint and run preflight. With the duck supported and all inputs idle, choose **Install Bridge**. When both services are ready, choose **Pair this terminal**, name the duck and open read-only health. If prompted, enter the duck account’s sudo password separately for each operation. The app does not save it. First setup needs no invitation code.

For an existing 0.1.0 or 0.1.1 pairing, open **Health → ZERO & services → Upgrade Bridge** or **Device settings → Upgrade or manage Bridge**. With the duck supported, walking policy off and all inputs idle, verify the SSH identity and run preflight. On a compatible Mac, leave **Enable on-site controls from this Mac** unchecked for read-only access. Checking it registers the Mac's public key for this duck. Upgrading restarts both Farm services and preserves the pairing. After reconnecting, check the Bridge version under **Health → ZERO & services**. The same section shows HOME position, walking policy, autonomous behavior, joystick mode, active input and physical gamepad connection.

If Bridge 0.2.x is already installed, open **Control**. An enrolled Mac on 0.2.0 or 0.2.1 offers **Upgrade Bridge** to install 0.3.0 with the existing pairing. Support the duck, disable walking and disconnect the physical gamepad before maintenance. Choose **Retry LAN connection** if the app is still using WebRTC. If **Enroll this Mac** appears, check **Enable on-site controls from this Mac** on the first screen. Enter only the SSH username (usually `radxa`). Farm uses the paired duck's authenticated LAN address. Verify its SSH host key, run preflight and confirm enrollment. This preserves the original pairing. For a view-only installation, use **Device settings → Upgrade or manage Bridge** and leave on-site controls unchecked.

Desktop and mobile builds open the console directly. **Docs** opens the public guide in the system browser. On supported V377 ducks with Bridge 0.3.0, **Control** shows measured joint angles and body tilt in 3D. Open the head camera on demand and close the preview to end your subscription. The preview starts at 90° clockwise. Each click on **Rotate** adds 90° and saves the angle for that duck on this client. **Health** separates ZERO temperature, peak servo temperature, servo bus voltage, control frequency and the number of fresh joint angles. Select a joint in the 15-row table to locate it on the model. Missing angles are dimmed and held at their last measurement.

For [on-site control](docs/LOCAL-CONTROL.md), open **Control** on the registered Mac. Check HOME position, walking policy and joystick mode on the virtual gamepad before choosing **Take control**. If control is unavailable, the gamepad explains what needs attention. If joystick mode is unknown after a restart, choose **Copy address** and open the original web console on port 8091 in a browser. It opens on the Control tab. Leave the sticks centered and wait for Farm to report Drive. You can skip this step when Take control is available.

Approval alone sends no stick or button input. With Bridge 0.2.1 or later, walking and turning use the full V377 range. Keyboard movement uses full travel. Active control has no fixed duration and releases after two idle minutes. For five minutes after owner verification, a new session on the same duck and LAN connection needs a fresh native confirmation. Legacy clients and 0.2.0 keep the 25% limit and two-minute session cap. Only the operator at the duck may authorize a session or use the gamepad. Browser, remote, mobile and guest sessions stay read-only on hardware.

| Target | Command | Output |
| --- | --- | --- |
| Linux ARM64 | `pnpm bridge` | `artifacts/duck-bridge-linux-arm64` |
| macOS on Apple silicon | `pnpm build:mac` | `artifacts/macos/MicroDuck Farm.app` |
| Windows x64 | `pnpm build:windows` | NSIS installer in `src-tauri/target/release/bundle/nsis/` |
| iOS Simulator | `pnpm build:ios && pnpm test:ios` | `artifacts/iphonesimulator/Farm.app` |
| iOS device | `pnpm build:ios:device` | Unsigned `artifacts/iphoneos/Farm.app` |
| Android ARM64 | `pnpm build:android` | Debug APK in `artifacts/android/` |

<details>
<summary>Platform setup and additional checks</summary>

- **Apple** — Install Xcode and XcodeGen. Add the iOS targets with `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`. Simulator tests require an installed iOS runtime.
- **Windows** — Use MSVC, WebView2, and Git Bash. To cross-compile from Apple silicon, see [the cross-build script](scripts/windows-cross.sh) and run `pnpm run build:windows:cross`.
- **Android** — Install JDK 21, the Android SDK and NDK, then set `JAVA_HOME`, `ANDROID_HOME`, and `NDK_HOME`. Run `rustup target add aarch64-linux-android`. The separate `pnpm test:android:rust` and `pnpm test:android:kotlin` checks do not produce an APK.
- **Linux service** — `pnpm test:linux-service` tests installation in QEMU with a verified Ubuntu ARM64 image.

</details>

## Documentation

The website, [online guide](https://microduckfarm.dev/docs), and console support English, Simplified Chinese, and Traditional Chinese. The default follows your browser language. Choose a language in the website or guide footer, or at the bottom of **Settings** in the console. Your choice is saved in this browser.

The engineering notes below are in Chinese.

- [Architecture](docs/ARCHITECTURE.md) and [device protocol](docs/PROTOCOL.md)
- [Hardware checklist](docs/HARDWARE.md) and [upstream compatibility](docs/UPSTREAM.md)
- [Deployment and rollback](docs/DEPLOY.md), [local configuration](.env.example), and [Worker secrets template](.dev.vars.example)
- [Design notes](docs/DESIGN.md) and [offline screenshot gallery](docs/SCREENS.html)

## Assets and Notices

See [asset credits and licensing](docs/LICENSES.md) and [third-party notices](public/notices.txt). This repository excludes upstream firmware, motion libraries, training assets, model weights, and proprietary meshes.
