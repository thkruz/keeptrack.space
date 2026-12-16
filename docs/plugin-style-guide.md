# KeepTrack plugin style guide

This guide is for people who write a KeepTrack plugin. It tells you how to name things, where to put
files, which imports to use and how to keep a plugin safe, translated and tested. A plugin that follows it
needs few changes when it is reviewed.

The worked example is **Most Tracked** ([`src/plugins/most-tracked/`](../src/plugins/most-tracked/)). Its source
and unit tests import only from `@keeptrack/plugin-api` (and its `catalog` and `testing` subpaths) and its own files, so you
can copy its structure. Its Playwright spec imports the host's `@test/e2e/*` fixtures, which community plugins do not have. For the API itself, see
[plugin-api.md](plugin-api.md). To move a plugin from API 1.x, see [plugin-api-migration.md](plugin-api-migration.md).

## Start from the scaffold

Run `npm run plugin -- create <name>`. It writes a plugin that already follows this guide, with a
side menu, locale files and tests. A test in the KeepTrack repository
(`scripts/plugin/__tests__/scaffold-plugin.test.ts`) checks that a fresh scaffold passes the import rule,
compiles, registers, runs and passes its own tests. Change the scaffold step by step and keep the checks green.

## Names

- The plugin folder and package use kebab-case: `launch-schedule`. The package name is
  `keeptrack-plugin-<name>`.
- The class uses PascalCase and ends in `Plugin` for new plugins: `LaunchSchedulePlugin`. Most Tracked keeps
  its older name, `MostTracked`.
- `id` equals the config key, and both appear in `keeptrack-plugin.json`. The config key is the PascalCase
  name, and it is the second part of every locale key: `plugins.<ConfigKey>.<key>`.
- DOM ids start with the folder name: `launch-schedule-menu`, `launch-schedule-bottom-icon`,
  `launch-schedule-refresh-btn`. A prefix stops your ids from clashing with the app or another plugin.
- Private members end in an underscore: `fetchData_`. Constants use `UPPER_SNAKE_CASE`.

## File layout

```text
launch-schedule/
  keeptrack-plugin.json     name, configKey, engine range, pluginApi range
  src/
    plugin.ts               the class: config, menu HTML, event wiring
    plugin-data.ts          pure functions (parsing, sorting, formatting), no DOM
    plugin.css              styles for your ids and classes only
    icon.png                32 by 32 icon, imported with a relative path
  locales/
    en.src.json             English text; the scaffold copies it for the other languages
  __tests__/
    plugin.test.ts          unit tests
```

Keep parsing and maths in a file with no DOM, as Most Tracked does with `most-tracked-data.ts`. Pure
functions are easy to test and easy to review. Keep assets (icons, CSS) inside the plugin folder and import
them with a relative path.

## Use the facade

- Import only from `@keeptrack/plugin-api` (and its subpaths), `ootk`, `vitest` and your own files. Never
  import `@app/*`, `@engine/*`, `@public/*` or `@test/*`. The list is in [plugin-api.md](plugin-api.md#import-rule).
- Check your plugin with `npm run plugin -- doctor <name>`. It lists each wrong import and the facade export to
  use instead.
- Before you write a lookup or a formatter, search the facade. For example, `getHostLabel` and
  `getStationModule` (in `@keeptrack/plugin-api/catalog`) already name station modules.
- If you need something the facade lacks, see "Add a facade export" in [plugin-api.md](plugin-api.md). Do not
  reach into the app.
- Declare the API range you build against in `keeptrack-plugin.json` (`"pluginApi": "^2.0.0"`).

## Text and translation

- Every word the user sees comes from a locale key, not from a string in the code. This covers labels, buttons,
  toasts, help text, tooltips and `aria-label` values.
- Put your keys under `plugins.<ConfigKey>` in `locales/en.src.json`. Read them with `pluginT7e('<ConfigKey>')`.
- Reuse shared keys (such as `help.overview`) through `t7e`. The wording then matches in every language, and you
  add no new strings.
- Do not build a sentence by joining pieces. Use one key with parameters: `tr('count', { n })`.
- Write short, plain sentences. Name the thing the user acts on ("Refresh"), not the mechanism.

## Safe HTML

- Never put untrusted data into `innerHTML` or the `html` template. Untrusted data includes catalog names,
  server responses, URL parameters, saved settings and anything a user typed.
- The `html` tag does not escape the values you insert. Wrap each value in `escapeHtml(...)`, or build the
  element with DOM calls (`createElement`, `textContent`, `setAttribute`).
- Most Tracked builds each row with DOM calls and `textContent`, because the names come from catalog data.
- Parse server data before use. Check types and ranges, drop what does not fit and cap the list length.
- Do not use inline event attributes (`onclick="..."`). Add listeners in code.

## Side menu layout

A menu that works can still look out of place. Compare yours with Most Tracked before you open a pull request.

- Add `kt-ui-v13` to the menu root and build with the `kt-*` blocks.
- Return `dragOptions` from `getSideMenuConfig()` so the menu can be resized:
  `{ isDraggable: true, minWidth: 400, maxWidth: 550 }`.
- Head each group with `<div class="kt-section-label">`, inside `<section class="kt-section">`. Do not use `<h5>`.
- Put action buttons (`kt-action`) in a "Data Actions" section. Put results in their own "Results" section.
- Every control must work on a phone-sized screen (about 390 by 844) and on a laptop.
- Give the bottom icon a label and a disabled reason when it cannot work (for example offline).

## Events

- Register with `EventBus.getInstance().on(EventBusEvent.<name>, handler)` inside `addJs()`, after
  `super.addJs()`.
- Touch the DOM only after `uiManagerFinal`. Before that, your menu does not exist yet.
- Keep handlers short. Move real work into a named method so a test can call it.
- Remove what you add: clear timers and abort pending requests when the plugin closes.
- A failed network call must not break the app. Catch it, disable the icon or show a message, and let the user
  retry. Do not toast on every failure.

## Settings and stored data

- To add controls to the app's settings screen, return an `ISettingsContribution` (see
  [plugin-api.md](plugin-api.md)).
- To keep your own values between visits, use `createPluginStorage('<ConfigKey>')`. It prefixes your keys, so you
  cannot overwrite the app's.
- Read a stored value defensively: it may be missing, from an older version or edited by hand.
- Do not write to `settingsManager` fields that the app owns.

## Tests

- Import the test kit from `@keeptrack/plugin-api/testing` only, never `@test/*`.
- Start each test with `setupStandardEnvironment()`. Add `standardPluginSuite(Plugin, '<ConfigKey>')` and, for a
  plugin with a bottom icon and side menu, `standardPluginMenuButtonTests(Plugin, '<ConfigKey>')`.
- Test the pure data file on its own. Test the plugin class for its menu, its events and its failure paths
  (bad response, offline, empty list).
- Mock `fetch` so a test never depends on a live server.
- Run them with `npm run plugin -- test <name>`.

## Before you open a pull request

1. `npm run plugin -- doctor <name>` reports no problems.
2. Your tests pass, and they cover the failure paths.
3. Every visible string has a locale key.
4. No untrusted value reaches `innerHTML` unescaped.
5. The menu works at phone width.
6. `keeptrack-plugin.json` has the correct `engine` and `pluginApi` ranges.
