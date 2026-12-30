import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { MobileManager } from '../mobileManager';

/** Round 5 phone drawer issues #153 to #157 (keeptrack-space-pro). */
describe('phone drawer and touch targets', () => {
  const drawerCss = readFileSync(resolve(__dirname, '../plugin-drawer.css'), 'utf8');
  const tail = drawerCss.slice(drawerCss.indexOf('Phone drawer and touch targets (issues #153 to #157)'));

  it('#153 keeps the account, sensors and palette plugins on phones', () => {
    for (const key of ['UserAccountPlugin', 'CommandPalettePlugin', 'SensorListPlugin', 'CustomSensorPlugin', 'LookAnglesPlugin', 'BestPassPlugin']) {
      expect(MobileManager.MOBILE_PLUGINS).toContain(key);
    }
  });

  it('#303 keeps the curated Pro menus on phones', () => {
    for (const key of ['ObservabilityPlanner', 'SatInfoBoxDoppler']) {
      expect(MobileManager.MOBILE_PLUGINS).toContain(key);
    }
  });

  it('#383 keeps the onboarding plugin on phones so the welcome tour can start', () => {
    expect(MobileManager.MOBILE_PLUGINS).toContain('OnboardingPlugin');
  });

  it('R20-F8 (#544) hides the Pro lock badge in the collapsed rail but not on rail-hover', () => {
    expect(drawerCss).toMatch(/\.plugin-drawer\.rail-mode:not\(\.rail-hover\) \.drawer-item \.drawer-item-lock \{\s*display: none !important;/u);
  });

  it('#143 stacks settings panes above their parent menu on phones', () => {
    expect(drawerCss).toMatch(/body \[id\$="-secondary"\]\.side-menu-parent \{\s*z-index: 102 !important;/u);
  });

  it('#155 caps the drawer at the viewport width', () => {
    expect(tail).toMatch(/max-width: 100vw !important/u);
    expect(tail).toMatch(/desktop-mode:not\(\.rail-mode\) \{\s*width: 100vw !important/u);
  });

  it('#156 scrolls the whole phone drawer and provides a close button', () => {
    expect(tail).toMatch(/\.plugin-drawer\.mobile-mode \{[^}]*overflow-y: auto/u);
    expect(tail).toMatch(/\.drawer-close-btn \{\s*display: flex;/u);
  });

  it('#157 shows the palette trigger on phones and sizes targets to 44px', () => {
    expect(drawerCss).not.toMatch(/\.drawer-search \{\s*display: none !important;/u);
    expect(tail).toMatch(/\.drawer-item \{\s*min-height: 44px/u);
    expect(tail).toMatch(/#search-holder \{\s*min-height: 44px/u);
    const tlPath = resolve(__dirname, '../../../plugins-pro/access-timeline/access-timeline.css');

    // The OSS-only CI job runs without the plugins-pro submodule.
    if (!existsSync(tlPath)) {
      return;
    }
    const tl = readFileSync(tlPath, 'utf8');

    expect(tl).toMatch(/__mode-btn \{\s*min-height: 44px/u);
    expect(tl).toMatch(/__tool-btn \{\s*width: 44px;\s*height: 44px/u);
  });
});

describe('Settings menu on phone (Z21, #206)', () => {
  it('keeps SettingsMenuPlugin enabled on phones', () => {
    expect(MobileManager.MOBILE_PLUGINS).toContain('SettingsMenuPlugin');
  });

  const drawerCss = readFileSync(resolve(__dirname, '../plugin-drawer.css'), 'utf8');

  it('#291 hides the account hint in the collapsed rail', () => {
    expect(drawerCss).toMatch(/\.drawer-item \.drawer-item-account-hint \{\s*display: none !important;/u);
  });
});
