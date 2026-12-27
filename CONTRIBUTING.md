# Contributing to KeepTrack

Thanks for your interest in contributing. This guide covers how to get a working
development environment, how to run the checks that CI runs, and what a good pull
request looks like.

## Development setup

You need:

- **Node.js 24 or later** (`engines` in `package.json` requires `>=24`)
- **pnpm 10 or later** (`corepack enable` will provide the pinned version)
- **git**

```bash
git clone --filter=blob:none https://github.com/YOUR-USERNAME/keeptrack.space
cd keeptrack.space
git submodule update --init --recursive -- src/engine/ootk
corepack enable
pnpm install --frozen-lockfile
pnpm start
```

`--filter=blob:none` skips old versions of files until you need them. In December
2026 it downloaded about 240 MB of Git data, compared with about 1.1 GB for the
full history. The working files take another 350 MB. Commands that read old
versions, such as `git blame`, fetch them when needed, so they need a network
connection.

`pnpm start` builds and serves the OSS app at `http://localhost:5544`. The first
load needs network access for catalog data. If the port is occupied, stop the
conflicting server or set `KEEPTRACK_DEV_PORT` to a free port before starting.
Playwright uses port 5544 by default.

Initialize only the public OOTK submodule as shown above. A recursive update of
all submodules also tries to fetch the private Pro repository. If Corepack is not
available, install the pnpm version recorded in `package.json` directly.

## Running tests

- `pnpm test` runs the unit suite. If Bun is installed, local runs and pushes
  that only modify existing tests use Bun for Node files checked against Vitest.
  All remaining files use Vitest. Pass a file path to run a single suite.
- File selections that consist entirely of verified DOM suites use plain jsdom.
  This also applies to pushes that only modify those tests. Full runs and mixed
  selections use the usual app fixture for the files in `test/scoped-dom-test-files.json`.
- `pnpm exec vitest run` runs the full reference suite, as CI does. Runner
  flags such as `--coverage` and `--update` also select Vitest.
- Before adding a Node file to `test/bun-test-files.json`, compare its full test
  names, outcomes and snapshots under both runners, individually and alongside
  the existing Bun files with isolation enabled.
- `pnpm run test:coverage` runs it with coverage.
- End-to-end tests use Playwright: `pnpm run test:e2e`. The specs live next to the
  code as `**/__tests__/*.spec.ts` under `src/`. A quick boot check is available
  with `pnpm run test:e2e:smoke`. You may need `pnpm exec playwright install chromium`
  the first time. Build the app with `pnpm run build` before running browser tests;
  Playwright starts a static server for `dist/`. See the
  [testing guide](docs/regression-testing.md) for details.

Unit tests for a plugin belong in that plugin's `__tests__/` folder, co-located
with the plugin code.

## Linting and code style

- `pnpm run lint` runs Biome over `src/`; `pnpm run lint:fix` auto-fixes.
- **Every regular expression must have the `u` flag** (the `v` flag is also
  accepted). A custom Biome plugin enforces this. Write `/[a-z]+/u.test(str)`,
  not `/[a-z]+/.test(str)`. This applies everywhere, including tests.
- Use **LF line endings**, never CRLF.
- Do not auto-format code outside your change. Format the lines you edit, not
  the whole file.
- TypeScript must type-check: `pnpm run typecheck`.

## Commit messages

Commits follow this format:

```text
type(scope): :emoji: message
```

Only the **type** and **message** are required; the scope and emoji are optional.

| type     | emoji                    |
| -------- | ------------------------ |
| feat     | `:sparkles:`             |
| fix      | `:bug:`                  |
| refactor | `:recycle:`              |
| test     | `:white_check_mark:`     |
| chore    | `:wrench:`               |
| docs     | `:memo:`                 |
| i18n     | `:globe_with_meridians:` |
| perf     | `:zap:`                  |
| style    | `:art:`                  |

Other accepted types: `build`, `ci`, `revert`.

Examples:

```text
feat(filter-menu): :sparkles: add command palette commands
fix(timeline): resolve playback state reset
docs: clarify dev setup
```

## Pull requests

- **Target the `develop` branch**, not `main`. Contributor PRs are merged into
  `develop`; the maintainer promotes `develop` to `main` for releases.
- Include a clear description of what changed and why, and reference related
  issues (`Fixes #123`).
- Add screenshots or GIFs for UI changes.
- Make sure `pnpm run lint`, `pnpm run typecheck`, and `pnpm test` pass locally.
  CI runs the same checks plus builds and a boot smoke test.

## Plugin architecture

Most features are plugins. Each plugin is a self-contained folder under
`src/plugins/<plugin-name>/` containing the plugin class, its own CSS file, its
tests in `__tests__/`, and its translations in `locales/`. Locale source files
are named `<lang>.src.json`, one per entry in `SUPPORTED_LOCALES` in
`src/locales/locales.ts`, and are compiled into the app's translation tables with `pnpm run generate-t7e`.
Do not reference translation keys that do not exist in the generated
`src/locales/keys.ts`. New plugins are registered in `src/plugins/plugins.ts`.
For external plugins, use the [plugin guide](src/plugins-external/README.md) and
[public Plugin API](docs/plugin-api.md) instead of importing internal modules.

Adding a plugin is the recommended way to add a feature; for changes to the
engine or rendering pipeline, open an issue first to discuss the approach.

## The pro submodule

Some commercial features live in a private submodule at `src/plugins-pro`. As an
open-source contributor you will not have access to it, and that is expected:
the OSS build, tests, and dev server all work with that folder empty. CI runs a
dedicated job that simulates exactly this setup, so you can develop and submit
PRs without it.

## Finding something to work on

- Issues labeled [Good First Issue](https://github.com/thkruz/keeptrack.space/labels/Good%20First%20Issue)
  are a good starting point.
- Browse [open issues](https://github.com/thkruz/keeptrack.space/issues) for bugs
  and feature requests.
- Ask questions in [GitHub Discussions](https://github.com/thkruz/keeptrack.space/discussions)
  or on [Discord](https://discord.gg/G4tJfSkmzx).
- For security issues, email <admin@keeptrack.space> privately instead of opening
  an issue.

## License

KeepTrack is licensed under AGPL-3.0. By contributing, you agree that your
contributions are licensed under the same terms.

## Releasing (maintainers)

Production deploys from the merge commit on `main`. The release commit that
semantic-release adds afterwards is marked `[skip ci]`, so the deployed build
carries the version that is in `package.json` when the pull request merges.
The version is therefore set before the merge:

1. On `develop`, run `npx tsx ./build/release-prep.ts`. It computes the next
   version from the Conventional Commits since the last `v*` tag (the same rules
   as `.releaserc.json`), then updates `package.json`, `docs/CHANGELOG.md`,
   `README.md` and `CITATION.cff`, and refreshes the bundled Vimpel catalog
   (`public/tle/vimpel.json`). Commit the result. `--print` shows the version
   without writing.
2. Open the pull request from `develop` to `main`. Use a merge commit, not a
   squash: a squash replaces the commits the version was computed from with the PR title.
3. The required check **Release version is new** runs
   `npx tsx ./build/release-prep.ts --check --live-url https://keeptrack.space/version.json`.
   It fails unless `package.json` holds the computed version, that version is newer
   than the latest release tag, and it differs from the version the live site
   reports (`version.json`; a missing file only skips that comparison).
   It also fails when nothing release-worthy is on the branch, or when the newest
   epoch in the bundled Vimpel catalog is more than 60 days old. Any commit added
   after release-prep can change the computed version: run release-prep again.
4. Merge. Cloudflare Pages deploys the merge commit with the new version.
5. The Release workflow runs semantic-release. It computes the same version, tags
   `vX.Y.Z`, publishes the GitHub release, and may add one `[skip ci]` commit that
   only refreshes `docs/CHANGELOG.md` (it lists the merge commit). The back-merge
   job then merges `main` into `develop`.

## Documentation and release notes

Update the relevant guide when a change affects setup, configuration, or public
behavior. Keep setup instructions here, architecture in `docs/technical.md`, and
plugin contracts in `docs/plugin-api.md`; link to them instead of copying them.

`docs/CHANGELOG.md` is generated by release automation. Do not edit it by hand or
create a separate version essay. For changes that warrant release highlights,
include a short description of the user-visible result and any migration steps
in the pull request.

## AI-assisted contributions

AI tools are optional. Contributors are responsible for checking the code,
claims, and tests they submit, including material produced with AI assistance.
