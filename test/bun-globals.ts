/**
 * Preload for `bun test` (see bunfig.toml): defines the build-time constants vitest injects through `define`, so
 * modules that read them at load (settings, plugin manifest) import under bun.
 */
Object.assign(globalThis, {
  __VERSION__: '0.0.0-test',
  __VERSION_DATE__: '1970-01-01T00:00:00.000Z',
  __COMMIT_HASH__: 'test',
  __IS_PRO__: false,
  __EDITION__: 'oss',
  __PRODUCT_SCOPE__: 'solar-system',
  __PROPAGATOR_BACKEND__: 'sgp4',
  __DEV_API_KEY__: '',
  __TURNSTILE_SITE_KEY__: '',
});
