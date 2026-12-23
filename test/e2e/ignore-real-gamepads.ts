import { type BrowserContext } from '@playwright/test';

/**
 * Hides controllers plugged into the test machine. The browser reports them to every page, so one in use during a run
 * put the app in controller mode (which hides the drawer footer) or raised the "not supported" notification in every
 * screenshot. Specs that need a controller define `navigator.getGamepads` themselves and dispatch their own events,
 * which are untrusted and still get through.
 */
export async function ignoreRealGamepads(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] });
    for (const type of ['gamepadconnected', 'gamepaddisconnected']) {
      window.addEventListener(
        type,
        (event) => {
          if (event.isTrusted) {
            event.stopImmediatePropagation();
          }
        },
        true
      );
    }
  });
}
