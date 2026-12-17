import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { getCapability, getCapabilityEntries } from '@keeptrack/plugin-api';
import { resetCapabilitiesForTest } from '@keeptrack/plugin-api/internal';
import { provideCapabilityForTest as provideCapability } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const load = (fake: Record<string, unknown>): void => {
  PluginRegistry.addPlugin(fake as never);
};

describe('plugin capabilities', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    resetCapabilitiesForTest();
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    resetCapabilitiesForTest();
  });

  it('is undefined while the owning plugin is not loaded and appears once it is', () => {
    provideCapability('OwnerA', 'watchlist', { addSat: () => undefined });
    expect(getCapability('watchlist', 'OwnerA')).toBeUndefined();
    expect(getCapability('watchlist')).toBeUndefined();

    load({ id: 'OwnerA' });
    expect(typeof getCapability('watchlist', 'OwnerA')?.addSat).toBe('function');
    expect(typeof getCapability('watchlist')?.addSat).toBe('function');
  });

  it('freezes the provider so a caller cannot replace a command', () => {
    const provider = { addSat: (): void => undefined };

    load({ id: 'OwnerA' });
    provideCapability('OwnerA', 'watchlist', provider);
    expect(Object.isFrozen(getCapability('watchlist', 'OwnerA'))).toBe(true);
    expect(() => {
      (getCapability('watchlist', 'OwnerA') as { addSat: unknown }).addSat = () => undefined;
    }).toThrow(TypeError);
  });

  it('keeps other owners when a stand-in owner is registered again (test helper only; real registration rejects a second one)', () => {
    const first = vi.fn();
    const second = vi.fn();

    load({ id: 'OwnerA' });
    load({ id: 'OwnerB' });
    provideCapability('OwnerA', 'watchlist', { addSat: first });
    provideCapability('OwnerB', 'watchlist', { addSat: vi.fn() });
    provideCapability('OwnerA', 'watchlist', { addSat: second });

    getCapability('watchlist', 'OwnerA')?.addSat(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(1);
    expect(getCapabilityEntries('watchlist').map((e) => e.ownerId)).toEqual(['OwnerB', 'OwnerA']);
  });

  it('returns a frozen entry list and stops offering a provider once its disposer runs', () => {
    load({ id: 'OwnerA' });
    const dispose = provideCapability('OwnerA', 'watchlist', { addSat: vi.fn() });

    expect(Object.isFrozen(getCapabilityEntries('watchlist'))).toBe(true);
    dispose();
    expect(getCapability('watchlist', 'OwnerA')).toBeUndefined();
  });

  it('rejects a provider that is not an object', () => {
    expect(() => provideCapability('OwnerA', 'watchlist', null as never)).toThrow(TypeError);
    expect(() => provideCapability('', 'watchlist', {} as never)).toThrow(TypeError);
  });

  it('derives the menu capability from a loaded plugin and never exposes the plugin instance', () => {
    const bottomMenuClicked = vi.fn();

    load({
      id: 'MenuOwner',
      bottomIconElementName: 'menu-owner-icon',
      sideMenuElementName: 'menu-owner-menu',
      isMenuButtonActive: true,
      bottomMenuClicked,
      enforceLoginGate: () => true,
      secretToken: 'x',
    });
    const menu = getCapability('menu', 'MenuOwner');

    expect(menu?.iconElementId).toBe('menu-owner-icon');
    expect(menu?.sideMenuElementId).toBe('menu-owner-menu');
    expect(menu?.isOpen).toBe(true);
    expect(Object.keys(menu ?? {})).not.toContain('secretToken');
    expect(Object.isFrozen(menu)).toBe(true);
    menu?.click();
    expect(bottomMenuClicked).toHaveBeenCalledTimes(1);
  });

  it('offers no menu capability for a plugin without an icon or a side menu', () => {
    load({ id: 'Plain' });
    expect(getCapability('menu', 'Plain')).toBeUndefined();
  });

  it('prefers the bottom icon callback when a plugin has both', () => {
    const bottomIconCallback = vi.fn();
    const bottomMenuClicked = vi.fn();

    load({ id: 'Both', bottomIconElementName: 'both-icon', bottomIconCallback, bottomMenuClicked, enforceLoginGate: () => true });
    getCapability('menu', 'Both')?.click();
    expect(bottomIconCallback).toHaveBeenCalledTimes(1);
    expect(bottomMenuClicked).not.toHaveBeenCalled();
  });

  it('notices a menu that a plugin gains after its first lookup', () => {
    const plugin: Record<string, unknown> = { id: 'Late' };

    load(plugin);
    expect(getCapability('menu', 'Late')).toBeUndefined();
    plugin.sideMenuElementName = 'late-menu';
    expect(getCapability('menu', 'Late')?.sideMenuElementId).toBe('late-menu');
  });
});
