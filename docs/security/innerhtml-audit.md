# innerHTML audit (#591)

Every raw HTML write (`.innerHTML =`, `.outerHTML =`, `insertAdjacentHTML(`) in `src` that carries an interpolated or variable value, one row per file. Writes of plain string literals are not listed.

Guard: `npm run lint` runs `node scripts/check-innerhtml.mjs`, which fails when a file has more such writes than the count in `scripts/innerhtml-allowlist.json`. A new site means: escape external values with `escapeHtml` (`@app/engine/utils/escape-html`) or write with `textContent`, then record the file in the allowlist (`node scripts/check-innerhtml.mjs --update`, then set status and source). Regenerate this table with `node scripts/check-innerhtml.mjs --table`.

Tooltips: `kt-tooltip` text is rendered through `sanitizeTooltipHtml` (allowlist of `b br code em i small span strong sub sup u`, attributes except `class` removed, other elements unwrapped, script/svg/iframe dropped), so a value interpolated into a tooltip attribute cannot inject an element or handler. Callers still escape names they put in tooltips.

Status values: `escaped` (external values go through escapeHtml or textContent), `safe-static` (locale strings, bundled asset URLs, element ids, numbers, code constants), `caller-escapes` (helper that takes HTML; callers are audited), `dev-tool` (script not shipped in the app).

| File | Sites | Status | Source of interpolated values |
|---|---|---|---|
| src/app/sensors/sensorManager.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/app/ui/bottom-menu.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/app/ui/layers-manager.ts | 1 | safe-static | color scheme legend markup built from locale strings and constants |
| src/app/ui/layers-popup-box.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/app/ui/plugin-drawer-helpers.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/app/ui/plugin-drawer.ts | 6 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/app/ui/search-manager.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/app/ui/splash-screen.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/input/input-manager.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/input/input-manager/touch-input.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/plugins/base-plugin.ts | 5 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/plugins/components/bottom-icon/bottom-icon-component.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/plugins/components/context-menu/context-menu-component.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/plugins/top-menu-plugin.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/rendering/show-fatal-error.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/ui/draggable-box.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/ui/draggable-modal.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/ui/material-select.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/ui/modal-confirm.ts | 2 | caller-escapes | title/message come from callers; every caller passes locale strings or escapeHtml output (command palette, find-sat escaped). Tracked with tour-engine in #676 |
| src/engine/utils/adviceManager.ts | 2 | safe-static | help title/text come from plugin help configs (locale strings), no runtime data |
| src/engine/utils/colorbox.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/engine/utils/get-el.ts | 1 | caller-escapes | helper; callers listed in this table |
| src/engine/utils/sanitize-tooltip-html.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/keeptrack.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/access-timeline/access-timeline.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/best-pass/best-pass.ts | 5 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/bottom-banner-sponsor/bottom-banner-sponsor.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/breakup-analysis-pro/breakup-analysis-pro.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/color-scheme-editor/color-scheme-editor.ts | 2 | safe-static | scheme labels are built-in strings; empty messages are locale strings |
| src/plugins-pro/command-palette/command-palette.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/create-sat/create-sat.ts | 1 | safe-static | country list is the bundled countryCodeList |
| src/plugins-pro/debug/debug-performance-panel.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/dops/dops.ts | 6 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/eclipse-solar-analysis/eclipse-solar-analysis.ts | 4 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/favorites-menu/favorites-menu.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/find-sat/find-sat.ts | 7 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/find-sat/token-input.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/fov-fade/fov-fade.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/imaging-opportunities/imaging-opportunities.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/keyboard-shortcuts/keyboard-shortcuts.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/kruczek-space/space-hud.ts | 1 | safe-static | instrument labels, key names and a canvas size, all code constants |
| src/plugins-pro/launchpad/launchpad.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/maneuver/maneuver.ts | 4 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/multi-view/multi-view.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/neighborhood-history/neighborhood-history.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/neighborhood-watch/neighborhood-watch.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/new-launch/new-launch.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/observation-reader/observation-reader.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/oem-reader/oem-reader.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/offline-bundle/offline-bundle-modal.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/optical-simulation/optical-simulation.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/plot-analysis/ric-plots-pro.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/reports-pro/reports-pro.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/sat-info-box-doppler/sat-info-box-doppler.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/sat-info-box-mission/sat-info-box-mission.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/satellite-fov/satellite-fov.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/satellite-interceptor/satellite-interceptor.ts | 1 | escaped | event.label is a locale string, escaped anyway; candidate names escaped |
| src/plugins-pro/scenario-management-pro/scenario-library-controller.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/scripts/browser-agent/remediation-dashboard-client.js | 6 | dev-tool | internal dashboard script, not shipped in the app bundle |
| src/plugins-pro/scripts/perf-bench/hover-probe.mjs | 2 | dev-tool | perf probe script, not shipped in the app bundle |
| src/plugins-pro/stk-file-handler/stk-file-handler.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/symbology/symbology-plugin.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/tip-and-cue/tip-and-cue.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/trajectory-compare/trajectory-compare.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/user-account/achievement-toast.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/user-account/ads-controller.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/user-account/modal-profile.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/user-account/user-account-button.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins-pro/user-account/user-account.ts | 2 | escaped | account full name reduced to two initials then escapeHtml; icon URLs bundled |
| src/plugins-pro/watchlist/watchlist.ts | 5 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/breakup-analysis/breakup-analysis.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/breakup/breakup.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/calculator/calculator.ts | 3 | safe-static | field definitions are code constants, labels are locale strings |
| src/plugins/classification-bar/classification-bar.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/countries/countries.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/create-sat/create-sat.ts | 1 | safe-static | country list is the bundled countryCodeList |
| src/plugins/date-time-manager/calendar.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/date-time-manager/date-time-manager.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/filter-menu/filter-menu.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/find-sat/find-sat.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/graphics-menu/graphics-menu.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/new-launch/new-launch.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/onboarding/get-started-card.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/onboarding/onboarding.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/onboarding/tour-engine.ts | 2 | caller-escapes | step texts are locale strings from the tour definition; see #676 |
| src/plugins/orbit-references/orbit-references.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/plot-analysis/ric-plots.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/plugin-manager/plugin-manager.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/reports/reports.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/sat-constellations/sat-constellations.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/sat-info-box-object/sat-info-box-object.ts | 24 | escaped | catalog country/launch site/vehicle escaped; flag key restricted to /^[a-z0-9/-]{1,16}$/; numbers formatted |
| src/plugins/sat-info-box/sat-info-box.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/satellite-photos/satellite-photos.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/sensor-list/sensor-list.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/sensor/sensor-info-plugin.ts | 9 | safe-static | numbers via toFixed; sensor text fields set with textContent |
| src/plugins/settings-menu/settings-menu.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/short-term-fences/short-term-fences.ts | 2 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/shortcut-editor/shortcut-editor.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/time-slider/time-slider.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/top-menu/top-menu.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/vcr/vcr.ts | 4 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/watchlist/watchlist-overlay.ts | 1 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/plugins/watchlist/watchlist.ts | 3 | safe-static | locale strings, bundled asset URLs, element ids, numbers, plugin-defined labels; or values already passed through escapeHtml |
| src/settings/presets/presets.ts | 1 | safe-static | time machine overlay built from a two-digit year and constants |
