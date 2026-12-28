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
> The browser demo uses simulated ducks. Hardware is read-only by default. Bridge 0.4.6 supports [the same pairing flow on macOS and iOS](docs/IOS-CONTROL.md) and [on-site control](docs/LOCAL-CONTROL.md) for one V377 firmware build. Confirm each session on the controlling device. Only an authenticated LAN connection can control hardware. Remote connections are read-only. An operator verified walking, strafing and turning on [one duck with 0.2.1](docs/HARDWARE.md). The operator also confirmed camera preview and rotation. Gamepad actions, including the 0.3.1 sit/stand fix and left kick, and joint calibration still need on-site verification. **STOP** releases Farm input. Braking time and distance remain unmeasured. Always confirm the duck is stationary on site.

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

### Frontend

The website and Tauri WebViews use React 19, strict TypeScript and Vite 8. The browser entry is [main.tsx](src/web/main.tsx). The [native entry](src/web/native.tsx) opens the console directly. Both use the [shadcn/ui components](src/web/components/ui/) and [Tailwind CSS 4 theme](src/web/base.css).

Use the `@/` alias for `src/web/`. Tailwind utilities use the `tw:` prefix to avoid collisions with existing layout classes. Keep the shared reset in place of Preflight. The website and native shells keep their own responsive rules, artwork and platform overrides.

The build scripts run directly on Node 22. Run `pnpm build:native` before compiling the macOS sandbox example. This generates the isolated WebView test script from [TypeScript](tests/native-sandbox.ts) outside the client bundle.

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

Generate an invitation on the approval page. In another browser, open [local simulator pairing](http://127.0.0.1:8787/app/add?simulator=1), enter the code in the default field, and request access. Return to the approval page to accept. **Use a demo code** is only for the built-in sandbox.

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

For Apple silicon Macs running macOS 12 or later, check [GitHub Releases](https://github.com/Jocs/microduck-farm/releases) for DMG, ZIP and TAR.GZ downloads. The app uses an ad hoc signature without Apple notarization. macOS may block the first launch. See the [release guide](docs/RELEASE.md) for checksums, installation and tag-based publishing.

Build native clients locally with Go, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), and the SDK for your target. Each client bundles the web UI and the Linux ARM64 bridge.

For first setup, choose **Connect nearby**, enter the duck’s SSH username and private IPv4 address, verify the host fingerprint and run preflight. With the duck supported and all inputs idle, choose **Install Bridge**. When both services are ready, choose **Pair this terminal**, name the duck and open read-only health. If prompted, enter the duck account’s sudo password separately for each operation. The app does not save it. First setup needs no invitation code.

For an existing 0.1.0 or 0.1.1 pairing, open **Health → ZERO & services → Upgrade Bridge** or **Device settings → Upgrade or manage Bridge**. With the duck supported, walking policy off and all inputs idle, verify the SSH identity and run preflight. During an upgrade, leaving **Enable on-site controls from this Mac** unchecked preserves the existing enrollment or read-only configuration. Checking it registers the Mac's public key for this duck. Upgrading restarts both Farm services and preserves the pairing. After reconnecting, check the Bridge version under **Health → ZERO & services**. The same section shows HOME position, walking policy, autonomous behavior, joystick mode, active input and physical gamepad connection.

For Bridge 0.2.0, 0.2.1, 0.3.0, 0.3.1, 0.3.2, 0.4.0, 0.4.1, 0.4.2, 0.4.3, 0.4.4 or 0.4.5, end any control session, support the duck, disable walking and disconnect the physical gamepad. On the enrolled Mac, open **Control → Upgrade Bridge**. Choose **Retry LAN connection** if the app is still using WebRTC. If the Mac is not enrolled, choose **Enroll this Mac**. Check **Enable on-site controls from this Mac** and enter only the SSH username (usually `radxa`). Farm uses the paired duck's authenticated LAN address. Verify its SSH host key, run preflight and confirm the target is **0.4.6**. The upgrade preserves the pairing. To remove the existing Mac enrollment, use **Repair Bridge** on Mac and leave on-site controls unchecked. Devices enrolled with pairing codes are managed separately.

Desktop and mobile builds open the console directly. **Docs** opens the public guide in the system browser. On supported V377 ducks with Bridge 0.3.0 or later, **Control** shows measured joint angles and body tilt in 3D. Open the head camera on demand and close the preview to end your subscription. The preview starts at 90° clockwise. Each click on **Rotate** adds 90° and saves the angle for that duck on this client. **Health** separates ZERO temperature, peak servo temperature, servo bus voltage, control frequency and the number of fresh joint angles. Select a joint in the 15-row table to locate it on the model. Missing angles are dimmed and held at their last measurement.

On iPhone and iPad, tap the menu or the duck’s name, or swipe in from the left edge to open **My farm**. Add or switch ducks there. **Docs**, **Simulation controls** and **App settings** sit below the list. The four bottom tabs follow the selected duck. On either Mac or iPhone, open **Device settings** on a paired device and choose **Generate pairing code**. On the new device, select **Add a duck → Pair with a code** on the same LAN. Match the short ID and certificate fingerprint before entering the code. This opens **Control**. Confirm each session on the device you are using. New hardware invitations are disabled. Existing guest access stays read-only and can be revoked. **Control** shows their 3D pose and optional camera feed. Use **Try simulation** to practice driving with virtual ducks.

For [on-site control](docs/LOCAL-CONTROL.md), connect over authenticated LAN and keep **Control** in the foreground on the paired iPhone or Mac. If joystick mode is the only missing reading after a restart and the safety checks pass, Farm checks the V377 web console once. This sends no stick or button input. If the mode stays unknown, retry the check or open the original console from Farm. You can also use **Copy address**. Leave both sticks centered and do not press Start. Once Bridge reports **Drive**, check HOME and walking policy, then choose **Take control** and confirm on that device.

On iOS, **Take control** requires Face ID or your passcode followed by a separate confirmation. On macOS, **Take control** opens the native Mac prompt directly. Check the duck ID and permitted actions before approving. Approval alone sends no stick or button input. On macOS, for five minutes after verification, each new session on the same connection, duck and permission scope needs a fresh native confirmation. **LB** requires the approval scope introduced in 0.3.1, a matching binding, skill and model. **Play dead** requires separate confirmation while the duck is standing still. Keep it supported throughout the 5.2-second zero-speed hold. An interruption can release torque.

On site with Bridge 0.2.1 or later, walking and turning use the full V377 range. Keyboard movement uses full travel. Active control has no fixed duration and releases after two idle minutes. Legacy clients and 0.2.0 keep the 25% limit and two-minute session cap. Paired iPhones and Macs can take control only over the authenticated LAN. Browsers, guests and remote connections stay read-only on hardware.

If voltage or servo temperature protection ends control, Bridge 0.3.2 records the triggering readings and the input release result in **Logs** and the diagnostic export. **Health** may already show newer readings. Check the duck on site before unlocking. Driving requires a new authorization even when Farm has confirmed input release.

| Target | Command | Output |
| --- | --- | --- |
| Linux ARM64 | `pnpm bridge` | `artifacts/duck-bridge-linux-arm64` |
| macOS on Apple silicon | `pnpm build:mac` | `artifacts/macos/MicroDuck Farm.app` |
| Windows x64 | `pnpm build:windows` | NSIS installer in `src-tauri/target/release/bundle/nsis/` |
| iOS Simulator | `pnpm build:ios && pnpm test:ios` | `artifacts/iphonesimulator/Farm.app` |
| iOS device | `pnpm build:ios:device` | Unsigned `artifacts/iphoneos/Farm.app` |
| Android ARM64 | `pnpm build:android` | Debug APK in `artifacts/android/` |

On macOS, `pnpm build:mac` uses the sole valid Apple Development identity on the local Mac. Reusing the same identity lets macOS recognise later builds. Switching from an ad hoc build may require approving previously stored Keychain items once. If several identities are available, set `FARM_MAC_SIGN_IDENTITY` to the intended certificate's fingerprint or full name. Automatic signing stops if the new app fails the previous developer-signed app's signing requirement.

CI and Macs without a development identity use ad hoc signing for a first build. To request this explicitly, run `FARM_MAC_SIGN_IDENTITY=- pnpm build:mac`. Ad hoc builds can prompt for Keychain access after each rebuild. These local packages are unnotarized. A development-signed app includes the signer's public certificate, so keep it local.

<details>
<summary>Platform setup and additional checks</summary>

- **Apple** — Install Xcode and XcodeGen. Add the iOS targets with `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`. Simulator tests require an installed iOS runtime. After `pnpm build:ios`, run `FARM_SIMULATOR_ID="<UDID>" pnpm test:ios:layout` on a clean iPhone or iPad simulator. Use `xcrun simctl list devices available` to find the UDID. See the [layout checks](docs/TESTS.md) and [screenshots](docs/SCREENS.html#ios).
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
