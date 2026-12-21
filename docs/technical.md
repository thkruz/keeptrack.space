# Architecture

KeepTrack separates rendering and shared services from satellite-specific logic
and feature plugins. Start with [development setup](../CONTRIBUTING.md) if you
want to run the app.

## Source layout

| Directory | Contents |
| --- | --- |
| [`src/engine/`](../src/engine/) | Rendering, cameras, input, shared services, and plugin infrastructure |
| [`src/app/`](../src/app/) | Satellite catalogs, sensors, analysis, and application UI |
| [`src/plugins/`](../src/plugins/) | Built-in feature plugins |
| [`src/plugins-external/`](../src/plugins-external/) | Installed external plugins and development instructions |
| [`src/webworker/`](../src/webworker/) | Background position, orbit, color, and analysis calculations |
| [`src/settings/`](../src/settings/) | Settings definitions and build presets |
| [`src/locales/`](../src/locales/) | Shared translations and generated translation keys |
| [`build/`](../build/) | Build configuration, profiles, and the development server |
| [`test/`](../test/) | Shared test fixtures, setup, and browser-test helpers |

The public orbital mechanics library, OOTK, is a Git submodule at
`src/engine/ootk/`. Commercial plugins live in a separate private submodule at
`src/plugins-pro/`. The OSS build works without the private module.

## Rendering and calculation

The renderer uses WebGL 2 and custom shaders for points, orbit lines, meshes,
and celestial bodies. Rendering code lives in `src/engine/rendering/`; camera
controls live in `src/engine/camera/` and `src/engine/input/`.

Web Workers perform calculations outside the UI thread. Start with
[`positionCruncher.ts`](../src/webworker/positionCruncher.ts) for position updates,
[`orbitCruncher.ts`](../src/webworker/orbitCruncher.ts) for orbit paths, and
[`colorCruncher.ts`](../src/webworker/colorCruncher.ts) for object colors.
Message definitions sit alongside the workers.

Catalog loading and object management live in `src/app/data/catalog-manager/`.
The simulation clock is managed by
[`TimeManager`](../src/engine/core/time-manager.ts). Displayed satellite positions
are propagated from orbital data for that clock time; they are not a stream of
measured positions.

The position cruncher worker's states, sequence numbers and message effects are documented in [worker-protocol.md](worker-protocol.md).

## Services, events, and plugins

[`ServiceLocator`](../src/engine/core/service-locator.ts) provides access to shared
managers. Events in `src/engine/events/` connect lifecycle steps and application
actions to listeners. Plugin infrastructure lives in `src/engine/plugins/`;
built-in plugins are registered in [`src/plugins/plugins.ts`](../src/plugins/plugins.ts).

Keep rendering and reusable infrastructure in the engine. Place
satellite-specific behavior in the app layer or feature plugins. Put reusable
astrodynamics calculations in OOTK.

External plugins use the versioned [`@keeptrack/plugin-api`](plugin-api.md)
interface. Follow the [external plugin guide](../src/plugins-external/README.md)
for installation, scaffolding, and compatibility checks.

## Persisted values and account sync

[`PersistenceManager`](../src/engine/persistence/persistence-manager.ts) is the only reader and writer of saved settings.
Account-scoped keys live in profiles managed by [`ProfileStore`](../src/engine/persistence/profile-store.ts): the guest profile
under the plain key names and one profile per signed-in account. A pointer record names the profile the device shows; tabs
follow it through storage events and apply the new values live. Plugins apply synced keys to the running app with
`registerAccountKeyApplier` (see [Account-synced keys](plugin-api-migration.md#account-synced-keys-profiles-appliers-and-events)).
The Pro account session attaches a cloud provider to the manager, which pulls once, builds the account profile, and then uploads
only changed keys from one tab per account. The state machine and its transitions are in the account session source
(`src/plugins-pro/user-account/account-session.ts`).

## Builds and configuration

Rspack bundles the application. The configuration is assembled in
[`build/webpack-manager.ts`](../build/webpack-manager.ts); its filename retains
the older bundler name. [`build/build-manager.ts`](../build/build-manager.ts)
coordinates builds and profiles.

- `pnpm start` runs the OSS watch build and development server.
- `pnpm run build` writes a production build to `dist/`.
- `pnpm run start:ci` serves the existing `dist/` without rebuilding it.

Build profiles select settings and content for different deployments. Some
profiles require private modules or deployment-specific assets; use the OSS
profile for public contributions. Publication commands require the maintainer's
infrastructure credentials and are not part of local setup.

## Translations

Plugin locale sources live in each plugin's `locales/` folder as
`<lang>.src.json`. `pnpm run generate-t7e` combines locale sources and generates
the translation keys. See the [contributing guide](../CONTRIBUTING.md#plugin-architecture)
for conventions when adding a plugin or translation.

## Verification

Use Biome for linting, TypeScript for type checks, Vitest for unit tests, and
Playwright for browser tests. Commands and a manual checklist are in the
[testing guide](regression-testing.md).

## Load-time budget

`npm run check:load-budget` boots a built `dist/` five times in a fresh headless Brave, Chrome or
Edge (CPU throttled 4x, local TLEs, all remote requests blocked) and compares the median of each
boot phase with `scripts/load-budget.json`. The budget is the recorded baseline median plus 15
percent; any phase over budget exits 1. Phases, in milliseconds since navigation start:

| Phase | Meaning |
| --- | --- |
| `dom_ready` | DOMContentLoaded end (main bundle download and parse) |
| `catalog` | catalog manager holds objects |
| `ui_init` | `uiManagerInit` fired (plugins loaded, menus built) |
| `ready` | `keepTrack.isReady`, the moment the `app_ready` event reports as `load_time_ms` |
| `long_task` | summed main-thread long tasks up to ready |

Build first (`npx tsx ./build/build-manager.ts production --profile=oss --skip-locales`, or
`npm run build:pro` with `--profile pro`), then run the check. Options: `--dist`, `--profile`,
`--runs`, `--port` (default 5622), `--throttle`, `--json <file>`. Only the oss profile has a recorded budget so far; `--profile pro` exits 2 until a baseline is written with `--write-baseline`. Re-record the baseline after an
intended change with `--write-baseline`. Run it on a quiet machine: other load widens the run
spread, which can exceed the 15 percent margin. It takes about a minute per profile and is not part
of pre-push. The field budget (GA4 `load_time_ms`, desktop, visible tab: median under 8 s, p75
under 12 s, p95 under 25 s) is tracked in the issue, not by this script.
