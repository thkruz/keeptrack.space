# API tour

A small example plugin that uses the plugin API main entry and every supported subpath
(`/analysis`, `/catalog`, `/rendering`, `/storage`, `/worker`, `/testing`). It never imports `/internal`.

| File | What it shows |
|---|---|
| `src/plugin.ts` | catalog read with `PluginApiUnavailableError` handling, an event handler through `this.scope_`, a bottom icon and side menu, two validated commands (`setTimeRate`, `setCameraZoom`), a worker started with `startPluginWorker` from a blob script, and release in `onDestroy` |
| `src/worker-entry.ts` | what a bundled worker script imports from `@keeptrack/plugin-api/worker` |
| `__tests__/plugin.test.ts` | unit test with `/testing`: init, behaviour, and that destroy leaves no listener, timer or worker |
| `tsconfig.facade.json` | compiles the plugin against the emitted declaration files only |

## Compile it the way a plugin author sees the API

The plugin resolves the API through `.d.ts` files, not through the app source:

1. Emit the declarations: `npx tsx -e "import('./scripts/plugin/lib/api-declarations').then((m) => m.emitFacadeDeclarations())"`
   (writes `build/plugin-api-declarations`, which git ignores).
2. Compile: `npx tsc -p docs/examples/plugin-api-tour/tsconfig.facade.json`.

Only the facade specifiers and `ootk` resolve. An import of an app path fails with "Cannot find module".
`scripts/plugin/__tests__/facade-declaration-compile.test.ts` runs both steps and checks that a planted
app import fails.

## Run the unit test

`npx vitest run docs/examples/plugin-api-tour`
