import { setupStandardEnvironment } from '@test/environment/standard-env';
import { describe, expect, it } from 'vitest';
import { PluginDrawer } from '../plugin-drawer';

/** #646: toasts over the open phone drawer must not take the taps meant for its items. */
describe('phone drawer and toasts (#646)', () => {
  it('marks the body only while the drawer is open', () => {
    setupStandardEnvironment();
    const drawer = new PluginDrawer();

    drawer.open();
    expect(document.body.classList.contains('plugin-drawer-open')).toBe(true);
    drawer.close();
    expect(document.body.classList.contains('plugin-drawer-open')).toBe(false);
  });
});
