# Brightest Satellites (example plugin)

Adds a bottom-menu button. Clicking it opens a side menu with the 5 brightest satellites that are in
sunlight at the current simulation time. Clicking a row selects that satellite.

It is written for plugin API 2.0 and imports only from `@keeptrack/plugin-api`,
`@keeptrack/plugin-api/analysis` and `ootk`. See [plugin-api-migration.md](../../plugin-api-migration.md).

The `/analysis` import (`SatMath`, `SunStatus`) arrives with the plugin API boundary PR, so this
example does not build on `develop` until that PR is merged.

Install it from a checkout of this folder:

```bash
npm run plugin -- add docs/examples/brightest-satellites
npm run plugin -- doctor keeptrack-plugin-brightest-satellites
```

"Brightest" means the lowest `vmag` among satellites that have one and are fully sunlit (`SunStatus.SUN`).
It does not check horizon visibility from a sensor.
