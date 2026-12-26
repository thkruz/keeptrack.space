import { setupStandardEnvironment } from '@test/environment/standard-env';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { PluginDrawer } from '../plugin-drawer';

/** #646: toasts over the open phone drawer must not take the taps meant for its items. */
describe('phone drawer and toasts (#646)', () => {
  const css = readFileSync(resolve(__dirname, '../phone-floating-clearance.css'), 'utf8');

  it('marks the body only while the drawer is open', () => {
    setupStandardEnvironment();
    const drawer = new PluginDrawer();

    drawer.open();
    expect(document.body.classList.contains('plugin-drawer-open')).toBe(true);
    drawer.close();
    expect(document.body.classList.contains('plugin-drawer-open')).toBe(false);
  });

  it('lets taps through the toast card on phone, but not through its button or link', () => {
    expect(css).toMatch(/body\.is-mobile-mode\.plugin-drawer-open #toast-container \.toast \{\s*pointer-events: none !important;/u);
    expect(css).toMatch(/body\.is-mobile-mode\.plugin-drawer-open #toast-container \.toast :is\(button, a\) \{\s*pointer-events: auto !important;/u);
  });
});
