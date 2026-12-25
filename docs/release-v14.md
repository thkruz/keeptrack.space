# KeepTrack v14.0.0: scope, breaking changes and release checklist

Status as of 2026-12-09. Current release: 13.17.0. The plan was approved on 2026-12-05 (tracked in the private planning repo;
PR numbers below are in this repo). Update the status
column when an issue closes. The generated changelog is `docs/CHANGELOG.md` (auto-changelog, `changelog.hbs`);
this file is the hand-written part: what is in the release, what breaks and what to run before tagging.

## Why v14 is a major

Third-party plugins pin `"engine": ">=13.0.0 <14.0.0"`. A major is the only window to remove deprecated
APIs, change DOM and CSS that plugins may rely on, and move the engine and plugin API boundaries. Features
that break nothing go to v14.x minors so they do not hold up the release.

## 1. Scope

### In v14.0.0 (milestone `v14.0.0`)

| What | Status |
| --- | --- |
| Remove deprecated APIs and legacy `keepTrackApi` call sites; plugin API 2.0.0 | Code merged (PR #1509, #1543 and a matching Pro PR). Issue open for the inventory and the v15 follow-ups |
| First-party plugins import only from the plugin API | In progress. Lint rule is at warning level; drive the count to 0, raise to error, add the release:check gate |
| Engine never imports app | Boundary work merged (PRs #1527 to #1542). `npm run check:engine-boundary` is wired into release:check. Issue open until the last PR is confirmed |
| Plugin API 2.0, 1.x to 2.0 migration guide, example community plugin | Plugin dependency declarations merged (PR #1512). Guide and example plugin still to publish |
| Replace remaining Materialize components with kt-ui-v13 | Open |
| CSP, nosniff, Referrer-Policy, Permissions-Policy | Open. Needs a week of clean Report-Only reports before enforcing |
| Cold start fix and published load-time budget | Open |
| Bundle size budget | Closed (PR #1507) |
| Remaining hardcoded English strings | Open |
| Revive skipped url-manager and color-scheme suites | Closed (PR #1508) |
| Session cookie mirror: Secure flag, shorter-lived contents | PR #1506 merged; issue open |
| innerHTML audit, external strings through `escapeHtml` | PR #1510 merged; issue open |
| Audit modal-confirm and tour-engine callers that pass HTML (leftover from the innerHTML audit) | Open |
| This plan | This document |

UI follow-ups that ship with v14.0.0: night-vision red, logged-in check (Ted), phone search
tap and embed check, Italian strings, pre-v13 help screenshots, Ops Center preset texture,
mesh zoom snap. All open. The Pro CI item is closed.

### Deferred to v14.x (milestone `v14.x`)

Features: mission mode, goal-based onboarding, help pages, Supporter plan, Organization plan,
home-page embeds, embed SDK on npm, orbit confidence, multi-sensor math, retention, and a set of smaller
feature requests. Process and infrastructure: release train and a set of smaller process items.

### Deferred to v15

Fourteen deprecated APIs stay in v14 because they have live callers, saved data that names them, or (for `PersistenceManager.validateStorage()`, which nothing calls) plugin code that must keep compiling, and no replacement with identical behaviour. The list, with what to use instead of each, is in `docs/plugin-api.md` ("Still deprecated and kept") and `docs/plugin-api-migration.md`:

- `ReportData.body`, `columns`, `isHeaders` (reports-core legacy fields)
- saved-settings fields `isSatLabelModeOn`, `earthPoliticalTextureQuality` and `hqOceanGlint`
- `SensorMath.getTearData` / `getTearr`, `SatMath.getAngleBetweenSatellitesAndSun`, `DetailedSensor` legacy FOV bounds
- the `sensorGroups` const, breakup legacy element-variation fields, the `PersistenceManager.storage` getter and `PersistenceManager.validateStorage()`

## 2. Breaking changes

Full tables with every symbol are in `docs/plugin-api.md` ("v14 removals" and "Removed in v14"). Summary and
migration steps:

### Plugin authors

| Change | Migration |
| --- | --- |
| Engine range is now `>=14.0.0 <15.0.0`. A plugin pinned to `<14.0.0` will not load | Test against v14, then set `"engine": ">=14.0.0 <15.0.0"` in `keeptrack-plugin.json` |
| `PLUGIN_API_VERSION` is `2.0.0` | Set `pluginApi` in `keeptrack-plugin.json` to a `^2.0.0` range. `plugin add` and `update` refuse a host outside the range unless `--force` |
| `keepTrackApi.analytics` removed | Use `trackEvent(event, params)` from `@keeptrack/plugin-api` (does nothing until telemetry starts) |
| `KeepTrackPlugin.singletonValue` removed | Delete the field; nothing read it |
| `settingsManager.touchCameraDecayFactor` removed | Use `momentumDamping` / `touchMomentumDamping` |
| `WebGLRenderer.resizePostProcessingTexture()` removed | Delete the call; the renderer reallocates its targets |
| `BufferGeometry.lookAt()` removed | `mat4.lookAt(mesh.geometry.localMvMatrix, eye, center, up)` with `mat4` from `@keeptrack/plugin-api/rendering` (experimental) |
| `UserProfile` (Pro `user-account/auth`) removed | `LegacyUserProfile` from `user-account/types` |
| `SatMath.pow2db`, `distance`, `findClosestApproachTime`, `getAngleBetweenTwoSatellites`, `getDirection`, `getSunDirection`, `getNodalPrecessionRate` removed | Use the ootk or satellite-object replacements in the "v14 removals" table. `pow2db` now throws for `power <= 0`; `getAngleBetweenTwoSatellites` replacement propagates to the date given |
| `StringPad.pad`, `padEmpty`, `trail0` removed | `String.prototype.padStart` / `padEnd` |
| Built-in plugins no longer call `keepTrackApi.getUiManager()`, `getMainCamera()`, `getLineManager()` | Built-in code uses `ServiceLocator` internally; it is not part of the plugin contract. Community plugins keep calling the `keepTrackApi` getters, which are unchanged |
| `PluginRegistry`, `ServiceLocator` and `keepTrackApi.getPluginByName` / `getPluginList` / `unregisterAllPlugins` removed from `@keeptrack/plugin-api` | `requirePlugin_` / `optionalPlugin_`, `keepTrackApi.checkIfLoaded(id)`, the helpers and the `keepTrackApi` getters. The removed names are first-party only (`@keeptrack/plugin-api/internal`); see docs/plugin-api-compatibility.md |
| Plugin import rule: first-party plugins import only from `@keeptrack/plugin-api` | Third-party plugins should do the same. Deep `@app/*` imports are not covered by the API version |
| Engine no longer imports app; several modules moved (math, objects, select, url-manager, settings interface) | Update deep imports. If you need something that is not exported, ask for it in the plugin API instead of importing the app path |

### Embedders and page owners

| Change | Migration |
| --- | --- |
| CSP and security headers on app.keeptrack.space (after enforcement) | Embed through the documented embed SDK. Inline scripts or third-party origins on the app page stop working; check the browser console for CSP reports |
| Materialize components replaced by kt-ui-v13 | Re-check any CSS or DOM selectors that target Materialize classes. The full class list comes from the Materialize replacement work; add it here when that closes |
| Session cookie mirror gets a Secure flag and shorter-lived contents | Anything that reads the mirror cookie over plain HTTP stops seeing it |
| Settings keys and URL params | No removals known. The `?misl=` throw is a bug fix, not a break. Confirm against the revived url-manager test results before release |
| Removed plugins | Not decided (deferred). Treat as none unless that changes |

## 3. Release checklist

Marked **Ted** means a human step; do not do these from an agent session.

### Automated gates (run from the parent repo)

| Gate | Command | Notes |
| --- | --- | --- |
| Full gate run | `npm run pro -- release:check` (add `--locales` for the 12-language sweep) | Rebuilds `dist`; do not run while an e2e server is up. `--skip=` and `--only=` take a comma list of ids |
| Typecheck and lint | `npm run typecheck`, `npm run lint`, `npm run lint:pro` | Run inside release:check as `gate.typecheck`, `gate.lint`, `gate.lintPro` |
| Engine boundary | `npm run check:engine-boundary` | 0 engine imports of app code |
| Plugin dependencies | `npm run pro -- plugin-deps` | 0 undeclared plugin-to-plugin uses. Planned as a release:check gate; confirm it is wired |
| First-party plugin imports | Biome rule `first-party-plugin-api-imports` | Warning today; must be 0 and an error before release. Add the release:check gate |
| Deprecated-symbol count | Planned release:check gate | Must be 0 for symbols not listed as kept; not wired yet |
| Locales | `npm run check:locales`, `npm run locale-matrix` | `release:check --locales` runs the sweep; hardcoded English closed by the string audit |
| Bundle budget | `npm run bundle-budget -- --profile=oss` (and `pro`) after the matching build | Baseline in `scripts/bundle-budget/baseline.json`; update it in the same PR as an intended increase. release:check runs it for both builds |
| Unit tests | `npm test`, `gate.vitest` | Full suite green |
| Playwright | `npm run test:e2e:gate` | Posts the `e2e/local` commit status for HEAD; see `docs/e2e-merge-gate.md` |
| Performance | `npm run pro -- perf-bench --compare` | Old against new, no regression |
| Load-time budget | keeptrack-stats `app_ready` data | Two weeks of data. Ted reviews |

### Live checks in Brave

Run on the production build (`build:pro`), Brave at `C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe`.
Zero page errors and zero CSP reports are the pass line. Cover: cold load, logged-in session, phone
width including search tap , embed , night vision, the Italian locale, one third-party
or example plugin built against API 2.0, and the URL params from `docs/technical.md`.

### Merge order

1. Merge the Pro (`keeptrack-space-pro`) PRs into its `develop` first.
2. Update the submodule pointer in the parent (`keeptrack.space`) so it points at a merged Pro commit; each parent PR that depends on a Pro PR says so in its body.
3. Merge the parent PRs into `develop`.
4. Run release:check and the live checks on parent `develop`.
5. **Ted:** merge `develop` into `main` (needs the `e2e/local` status for the PR head SHA).
6. **Ted:** the Release workflow runs only on a push to `main` and creates the tag itself, so do not tag by hand. The merge in step 5 triggers it. `.releaserc.json` treats any breaking commit (`!` after the type, or a `BREAKING CHANGE:` footer) as a major release, so the next version is 14.0.0. Read the release and tag back from GitHub afterward.
7. Build and deploy the site from the release tag (`v14.0.0`), not from `main`, so the service-worker cache name changes and installed clients pick up the new version.

Rollback: disable the Release workflow before merging a revert into `main`; otherwise the revert is released as a new version. Re-enable it after the revert is deployed.

### Human-only steps (Ted)

- Switch CSP from Report-Only to enforce after a week of clean reports; Cloudflare dashboard or Worker deploy.
- Deploys, database migrations, Turnstile and hook settings from the deploy list; secrets (`NOTIFIER_TOKEN`, `CF_ANALYTICS_TOKEN`) are set by Ted.
- Review load-time numbers and the bundle budget baseline.
- Sign off the migration guide and example plugin and the logged-in check.
- Pin an ootk release if any ootk-dependent work goes in.
- Review the changelog and write the short release highlights.
- `develop` to `main` merge (the Release workflow creates `v14.0.0`).

### Suggested order

1. Start the CSP Report-Only week now; it is clock time.
2. Finish the first-party import rule and the plugin API 2.0 guide together (each missing import becomes an API 2.0 addition, then the guide), the Materialize replacement alongside.
3. Wire the missing release:check gates (deprecated-symbol count, first-party imports, plugin-deps) and finish the cold-start fix.
4. UI follow-ups, the hardcoded-English strings, the modal-confirm HTML audit.
5. Run the checklist above.
