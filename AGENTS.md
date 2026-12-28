# MicroDuck Farm

## Hardware and authorization

- Read [the hardware checklist](docs/HARDWARE.md) and [on-site controls](docs/LOCAL-CONTROL.md) before device work. Never authorize a physical session or issue physical movement commands as an agent, test or automation. Use isolated simulators for motion tests. Report simulated results separately from observations made by a person on site. See [pairing and LAN control](docs/IOS-CONTROL.md) for the shared iOS and macOS workflow.
- Keep iOS and macOS equal for pairing and operation. One type of single-use LAN code pairs either client directly with the duck. Both may issue codes for other devices. Preserve existing enrollments. Disable hardware invitations. Existing guests retain read-only access until expiry or revocation. Keep invitations confined to simulations. Full on-site control requires authenticated LAN. Only one terminal may control a duck at a time.
- Require a fresh native confirmation for each control session. Release on exit, backgrounding, lock, switching ducks, lost connection, revoked access or invalid feedback. Never resume control automatically. Keep independent motion protection and input deadlines intact.
- Hardware control is LAN-only on paired native clients. Keep WebRTC and cellular links read-only, including when an older peer advertises a remote permit.
- Browsers, Android, guests, other remote links and unsupported clients remain read-only for hardware. Never expose secrets, pairing codes, private links or camera footage in logs or evidence.

## Repository map

- `src/core/` contains the shared protocol and device state machine. `src/simulator/` runs the simulator.
- `src/web/` contains the React site and console. `src/worker/` handles pairing and signaling with Cloudflare Durable Objects.
- `bridge/` contains the Go device service, independent monitor and test peers. `src-tauri/` contains Rust and platform-specific native client code.
- `art/` contains asset generators. Put shipped images, models and fonts in `public/`.

## Develop and verify

Use Node.js 22.22.3 and pnpm 12.16.1 from the repository root. Run `pnpm install --frozen-lockfile` to install dependencies. Source `scripts/tools.sh` for workspace Go and Rust toolchains when needed.

- `pnpm dev` starts Vite at `http://127.0.0.1:5173` and the local Worker at `http://127.0.0.1:8787`. Check prerendering and caching through the Worker.
- `pnpm build` verifies notices, bundles the site and prerenders into `dist/`. Use `pnpm build:mac` for macOS and `pnpm build:ios:device` for the unsigned iOS device build.
- Run `pnpm lint`, `pnpm typecheck` and `pnpm test`. Add regression cases under `tests/*.test.ts` or `tests/browser/*.spec.ts`. Run `go test ./...` in `bridge/` and `cargo test --locked` in `src-tauri/` for changes there.
- For browser tests, install Go and FFmpeg, run `pnpm exec playwright install chromium webkit` and `pnpm build:peers`, then run `pnpm test:e2e` with `pnpm dev` running.
- `FARM_QUICK=1 pnpm test:all` runs PR software checks. Omit `FARM_QUICK=1` to include the 30-minute simulator soak. Review changes under `docs/evidence/` before staging.

## Style and review

Use Biome (`pnpm format`) with two spaces, 106 columns, single quotes and semicolons only where needed. Use PascalCase for React components and files, camelCase for functions and lowercase module names such as `frame-age.ts`. Use `gofmt` for Go and `cargo fmt` in `src-tauri/`.

Write imperative commit subjects such as `fix(worker): ignore stale close events`. Describe changes, link issues, list checks and attach redacted screenshots for UI changes.
