import { collectDrawerItems, renderUtilityFooter } from '@app/app/ui/plugin-drawer-helpers';
import { attachTopMenuNavHost } from '@app/app/ui/top-menu-nav';
import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { IconPlacement, UtilityGroup } from '@app/engine/plugins/core/plugin-capabilities';
import { TopMenuPlugin } from '@app/engine/plugins/top-menu-plugin';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { settingsManager as moduleSettings } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const addRaw = (plugin: Any) => {
  Any_registry().loadedPlugins.push(plugin);
};
const Any_registry = () => (PluginRegistry as Any).instance_;

const iconPlugin = (over: Record<string, unknown> = {}) => ({
  id: 'P1',
  bottomIconElementName: 'p1-icon',
  bottomIconImg: 'p1.png',
  bottomIconLabel: 'P One',
  isBottomIconHidden: false,
  iconPlacement: IconPlacement.BOTTOM_ONLY,
  menuMode: [MenuMode.ALL, MenuMode.ANALYSIS],
  isIconDisabled: false,
  isLoginRequired: false,
  ...over,
});

describe('collectDrawerItems helpers (j2)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '';
  });

  it('puts a bottom-only plugin in its first non-ALL mode group', () => {
    addRaw(iconPlugin());
    const { menuGroups, utilityGroups } = collectDrawerItems();

    expect(menuGroups[`mode-${MenuMode.ANALYSIS}`].items.map((i) => i.id)).toEqual(['p1-icon']);
    expect(Object.values(utilityGroups).every((g) => g.items.length === 0)).toBe(true);
  });

  it("uses the app's own names for the groups that it names", () => {
    const key = `mode-${MenuMode.ANALYSIS}`;
    const usual = collectDrawerItems().menuGroups;

    settingsManager.drawerGroupNames = { [key]: 'Journeys' };
    try {
      const { menuGroups } = collectDrawerItems();

      expect(menuGroups[key].label).toBe('Journeys');
      expect(menuGroups[`mode-${MenuMode.CATALOG}`].label).toBe(usual[`mode-${MenuMode.CATALOG}`].label);
    } finally {
      settingsManager.drawerGroupNames = null;
    }
  });

  it('falls back to the catalog mode and honours drawerGroupKey', () => {
    addRaw(iconPlugin({ id: 'P2', bottomIconElementName: 'p2-icon', menuMode: [MenuMode.ALL] }));
    addRaw(iconPlugin({ id: 'P3', bottomIconElementName: 'p3-icon', drawerGroupKey: 'about' }));
    const { menuGroups } = collectDrawerItems();

    expect(menuGroups[`mode-${MenuMode.CATALOG}`].items.map((i) => i.id)).toEqual(['p2-icon']);
    expect(menuGroups.about.items.map((i) => i.id)).toEqual(['p3-icon']);
  });

  it('routes utility plugins to the footer group for their utility group', () => {
    addRaw(iconPlugin({ id: 'U1', bottomIconElementName: 'u1', iconPlacement: IconPlacement.UTILITY_ONLY, utilityGroup: UtilityGroup.CAMERA_MODE }));
    addRaw(iconPlugin({ id: 'U2', bottomIconElementName: 'u2', iconPlacement: IconPlacement.BOTH, utilityGroup: UtilityGroup.SETTINGS_TOGGLE }));
    addRaw(iconPlugin({ id: 'U3', bottomIconElementName: 'u3', iconPlacement: IconPlacement.UTILITY_ONLY }));
    const { utilityGroups } = collectDrawerItems();

    expect(utilityGroups['utility-camera'].items.map((i) => i.id)).toEqual(['u1']);
    expect(utilityGroups['utility-settings'].items.map((i) => i.id)).toEqual(['u2']);
    expect(utilityGroups['utility-layers'].items.map((i) => i.id)).toEqual(['u3']);
    expect(utilityGroups['utility-camera'].items[0].pluginId).toBe('U1');
  });

  it('skips hidden plugins and plugins without an icon', () => {
    addRaw(iconPlugin({ id: 'H1', isBottomIconHidden: true }));
    addRaw(iconPlugin({ id: 'H2', bottomIconImg: '' }));
    addRaw(iconPlugin({ id: 'H3', bottomIconElementName: '' }));
    const { menuGroups } = collectDrawerItems();

    expect(Object.values(menuGroups).every((g) => g.items.length === 0)).toBe(true);
  });

  it('adds top menu plugins to About only when their button has an image', () => {
    const withImg = Object.create(TopMenuPlugin.prototype) as Any;
    const noImg = Object.create(TopMenuPlugin.prototype) as Any;

    withImg.id = 'tm-a';
    noImg.id = 'tm-b';
    addRaw(withImg);
    addRaw(noImg);
    document.body.innerHTML = '<div id="tm-a-btn" kt-tooltip="Tip A"><img src="http://localhost/a.png"></div><div id="tm-b-btn"></div>';
    const { menuGroups } = collectDrawerItems();

    expect(menuGroups.about.items).toHaveLength(1);
    expect(menuGroups.about.items[0]).toMatchObject({ id: 'tm-a', label: 'Tip A', isTopMenu: true });
  });

  it('uses the plugin id as the label and delayedsrc when the button has no tooltip', () => {
    const tm = Object.create(TopMenuPlugin.prototype) as Any;

    tm.id = 'tm-c';
    addRaw(tm);
    document.body.innerHTML = '<div id="tm-c-btn"><img delayedsrc="late.png"></div>';
    const { menuGroups } = collectDrawerItems();

    expect(menuGroups.about.items[0]).toMatchObject({ label: 'tm-c', imgSrc: 'late.png' });
  });

  it('maps top menu nav items and keeps only the utility ones', () => {
    const handle = attachTopMenuNavHost(() => [
      { id: 'sound-btn', icon: 'sound.png', tooltip: 'Sound', order: 3 },
      { id: 'layers-menu-btn', icon: 'layers.png', order: 4 } as Any,
      { id: 'other-btn', icon: 'other.png', order: 5 } as Any,
    ]);

    onTestFinished(() => handle.dispose());
    document.body.innerHTML = '<div id="sound-btn" class="bmenu-item-disabled" kt-tooltip="Rendered"><img src="http://localhost/s.png"></div>';
    const { utilityGroups } = collectDrawerItems();
    const items = utilityGroups['utility-settings'].items;

    expect(items.map((i) => i.id)).toEqual(['sound-btn', 'layers-menu-btn']);
    expect(items[0]).toMatchObject({ label: 'Rendered', imgSrc: 'http://localhost/s.png', isDisabled: true, order: 3, isTopMenu: true });
    expect(items[1]).toMatchObject({ label: 'layers-menu-btn', imgSrc: 'layers.png', isDisabled: false });
  });

  it('skips the companion link plugin', () => {
    addRaw(iconPlugin({ id: 'CompanionLinkPlugin' }));
    const { menuGroups } = collectDrawerItems();

    expect(Object.values(menuGroups).every((g) => g.items.length === 0)).toBe(true);
  });
});

describe('renderUtilityFooter icon html (j2)', () => {
  let savedLoginGate: boolean;

  beforeEach(() => {
    setupStandardEnvironment();
    savedLoginGate = moduleSettings.isDisableLoginGate;
    document.body.innerHTML = '<div id="drawer-utility-footer"></div>';
  });

  afterEach(() => {
    moduleSettings.isDisableLoginGate = savedLoginGate;
  });

  const render = (item: Record<string, unknown>) => {
    renderUtilityFooter({ g: { label: 'G', items: [{ id: 'x', label: 'Lbl', imgSrc: 'i.png', isTopMenu: false, order: 0, ...item }] } } as Any);

    return document.getElementById('drawer-utility-footer')!.innerHTML;
  };

  it('renders a plain plugin icon', () => {
    const html = render({ pluginId: 'PX' });

    expect(html).toContain('data-plugin-id="x"');
    expect(html).toContain('id="PX-utility-icon"');
    expect(html).not.toContain('aria-disabled');
  });

  it('puts every icon in the Tab order as a button, also a disabled one', () => {
    for (const isDisabled of [false, true]) {
      render({ pluginId: 'PX', isDisabled });
      const icon = document.getElementById('PX-utility-icon')!;

      expect(icon.getAttribute('role')).toBe('button');
      expect(icon.tabIndex).toBe(0);
    }
  });

  it('renders top menu, disabled and login gated flags', () => {
    moduleSettings.isDisableLoginGate = false;
    const html = render({ isTopMenu: true, isDisabled: true, isLoginRequired: true });

    expect(html).toContain('data-top-menu-id="x"');
    expect(html).toContain('bmenu-item-disabled');
    expect(html).toContain('bmenu-item-pro');
    expect(html).toContain('data-pro-gated');
    expect(html).toContain('aria-disabled="true" aria-label="Lbl"');
  });

  it('omits the pro class when the login gate is disabled and adds a reason to disabled plugins', () => {
    moduleSettings.isDisableLoginGate = true;
    const html = render({ isDisabled: true, isLoginRequired: true });

    expect(html).not.toContain('bmenu-item-pro');
    expect(html).toContain('data-pro-gated');
    expect(html).toContain('aria-disabled="true"');
  });
});
