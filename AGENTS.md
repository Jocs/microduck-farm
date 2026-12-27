# Repository Guidelines

## Project Structure

- `src/core/` defines the device state machine and protocol shared by the browser demo and `src/simulator/`.
- `src/web/` contains the React site and console. `src/worker/` handles pairing and signaling through Cloudflare Durable Objects.
- `bridge/` contains the Go device service and test peers. `src-tauri/` houses the Rust code for desktop and mobile clients.
- `art/` contains asset generators. Place shipped images, models, and fonts in `public/`.

## Development Commands

Use Node.js 22.22.3 and pnpm 12.16.1 to match CI. Run commands from the repository root.

- `pnpm install --frozen-lockfile` installs locked dependencies.
- `pnpm dev` starts Vite at `http://127.0.0.1:5173` and the local Worker at `http://127.0.0.1:8787`. Use the Worker to check prerendered routes and caching.
- `pnpm build` checks third-party notices, bundles the site, and prerenders pages into `dist/`.
- `pnpm lint` runs Biome. `pnpm typecheck` checks strict TypeScript without emitting files.

## Coding Style & Naming

Run `pnpm format` to apply Biome’s two-space indentation, 106-column line width, single quotes, and semicolons only where needed. Use PascalCase for React components and their files (`Cockpit.tsx`), camelCase for functions, and lowercase module names (`frame-age.ts`). Use `gofmt` for Go and `cargo fmt` in `src-tauri/` for Rust.

## Testing

- Run `pnpm test` for `node:test` cases in `tests/*.test.ts` via `tsx`. Add regression cases for changed behavior. CI sets no coverage percentage.
- Put Playwright scenarios in `tests/browser/*.spec.ts`. With Go and FFmpeg installed, run `pnpm exec playwright install chromium webkit` and `pnpm build:peers`. Keep `pnpm dev` running in another terminal during `pnpm test:e2e`.
- Run `FARM_QUICK=1 pnpm test:all` for the PR software checks. Omit `FARM_QUICK=1` to include the 30-minute simulator soak. Review changes under `docs/evidence/` before staging.

## Commits & Pull Requests

Follow the imperative commit subjects in Git history, such as `fix(worker): ignore stale close events` or `docs: update hardware checks`. Describe the behavior change, link relevant issues, list checks run, and attach screenshots for UI changes. Redact pairing codes and credentials.

## Hardware Boundaries

Physical motion writes are disabled by default. Only the user, present on site, may authorize one control session for a specific paired duck in the Mac client and operate that duck personally. Require fresh authorization after release, switching ducks, losing the connection or ending the session. Browsers, guests, mobile clients and remote links remain read-only for hardware. Never issue physical movement commands from an agent, test or automation. Use the simulator for movement tests and distinguish simulated results from hardware observations. See [the hardware checklist](docs/HARDWARE.md) before working with a device.
