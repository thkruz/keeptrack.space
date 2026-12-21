# keeptrack-plugin-pass-timeline

A KeepTrack plugin (Pass Timeline).

A plugin for [KeepTrack.space](https://github.com/thkruz/keeptrack.space).

## Develop

The plugin needs the KeepTrack engine to compile against. Two common setups:

**A. Develop inside a KeepTrack checkout (recommended)**

```bash
git clone https://github.com/thkruz/keeptrack.space
cd keeptrack.space
npm install
npm run plugin -- create my-plugin      # scaffolds src/plugins-external/keeptrack-plugin-my-plugin
npm run plugin -- dev PassTimelinePlugin    # boots the app with only this plugin, live-reload
```

Edit the files under `src/plugins-external/keeptrack-plugin-pass-timeline/`, then push them to
their own git repo (`git remote add origin …` from inside the plugin folder).

**B. Develop standalone**

Clone this repo next to a `keeptrack.space` checkout (so the `../keeptrack.space`
paths in `tsconfig.json` resolve), or clone KeepTrack into `.keeptrack-space/`.
Then `npm install` here for editor type-checking.

## Install (for users)

```bash
# From a KeepTrack checkout:
npm run plugin -- add https://github.com/YOU/keeptrack-plugin-pass-timeline
npm run build   # or restart `npm start`
```

## The three hard rules

1. The entry (`src/plugin.ts`) must have a **named export** matching `className`
   in `keeptrack-plugin.json` (`PassTimelinePlugin`).
2. The class's `readonly id` must **equal** its `configKey` (`PassTimelinePlugin`).
3. Import only from `@keeptrack/plugin-api` (tests: also `@keeptrack/plugin-api/testing`
   and `vitest`), `ootk`, and your own files. Keep `"pluginApi"` in
   `keeptrack-plugin.json` at the facade version you build against.
   `npm run plugin -- doctor PassTimelinePlugin` checks all three. Reference:
   [docs/plugin-api.md](https://github.com/thkruz/keeptrack.space/blob/main/docs/plugin-api.md).

## License

MIT. Note: KeepTrack itself is AGPL-3.0. A plugin compiled into a KeepTrack build
becomes part of that combined work, so distribute accordingly.
