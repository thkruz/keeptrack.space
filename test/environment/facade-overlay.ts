/**
 * Test helper for the plugin-API migration (#671). Plugin code now imports through '@keeptrack/plugin-api', whose
 * re-exports are bound to the real modules before a test's vi.mock() registers. `overlayFacade` returns the real
 * facade with the named exports replaced by getters onto the mocked module, so the test's own mock keeps
 * controlling what the plugin sees. The getters are lazy: a name the mock factory does not define only throws
 * when the plugin actually reads it, the same as a direct import of the mocked module.
 *
 * Use it from a `vi.mock('@keeptrack/plugin-api', async (importOriginal) => ...)` factory; see
 * scripts/codemods/plugin-api-imports.mjs (--with-mocks), which writes these.
 */
export type FacadeOverlay = [mocked: object, names: Record<string, string>];

export function overlayFacade<T extends object>(original: T, overlays: FacadeOverlay[]): T {
  const out = { ...original } as Record<string, unknown>;

  for (const [mocked, names] of overlays) {
    for (const [facadeName, key] of Object.entries(names)) {
      const source = mocked as Record<string, unknown>;

      Object.defineProperty(out, facadeName, { enumerable: true, configurable: true, get: () => source[key] });
    }
  }

  return out as T;
}
