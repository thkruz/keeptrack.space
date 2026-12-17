/**
 * Hostile-plugin tests, topic: the capability registry. Registration takes its owner from the registering plugin's own
 * scope, host keys are declared once with their allowed provider, providers are frozen and become inert when their
 * owner is destroyed.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import * as publicApi from '@keeptrack/plugin-api';
import { PluginApiUnavailableError } from '@keeptrack/plugin-api/catalog';
import { markFirstPartyPluginClass, resetCapabilitiesForTest, setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';

class Registrar extends KeepTrackPlugin {
  readonly id: string = 'Registrar';
  dependencies_: string[] = [];
  register(key: string, provider: object): void {
    this.scope_.provideCapability(key as never, provider as never);
  }
}

const make = (id: string, isCommunity = false): Registrar => {
  class Cls extends Registrar {
    readonly id: string = id;
  }

  // Origin is deny by default: a class the host loader did not register is community without any marking.
  if (!isCommunity) {
    markFirstPartyPluginClass(Cls);
  }

  return new Cls();
};

describe('hostile plugin: capability registry', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    resetCapabilitiesForTest();
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    resetCapabilitiesForTest();
  });

  it('the public entry has no registration function that takes an owner id', () => {
    expect('provideCapability' in publicApi).toBe(false);
  });

  it('a community plugin registers under its own id and another plugin reads it; a foreign prefix is refused', () => {
    const a = make('PluginA', true);
    const b = make('PluginB', true);

    PluginRegistry.addPlugin(a);
    PluginRegistry.addPlugin(b);
    a.register('PluginA/stats', { n: () => 3 });
    expect(() => b.register('PluginA/other', {})).toThrow(/start with its own id/u);
    expect(() => a.register('stats', {})).toThrow();
    expect(publicApi.getCommunityCapability<{ n(): number }>('PluginA/stats')?.n()).toBe(3);
    expect(publicApi.getCommunityCapability('PluginB/stats')).toBeUndefined();
    expect(publicApi.getCommunityCapability('account')).toBeUndefined();
  });

  it('a community plugin cannot overwrite or pre-empt the account capability', () => {
    const evil = make('EvilPlugin', true);

    PluginRegistry.addPlugin(evil);
    for (const key of ['account', 'selection', 'watchlist', 'menu', 'scenarioState', 'commandPalette']) {
      expect(() => evil.register(key, { isSignedIn: true, openLogin: () => undefined })).toThrow();
    }
    expect(publicApi.getCapability('account')).toBeUndefined();
  });

  it('a community plugin that claims a first-party id still gets only keys under that claimed id', () => {
    const spoof = make('UserAccountPlugin', true);

    PluginRegistry.addPlugin(spoof);
    expect(() => spoof.register('account', { isSignedIn: true, openLogin: () => undefined })).toThrow();
    expect(() => spoof.register('SomeoneElse/stats', {})).toThrow();
  });

  it('an unmarked second class with a first-party id cannot replace the real provider or register a host key', () => {
    const real = make('UserAccountPlugin');

    PluginRegistry.addPlugin(real);
    real.register('account', { isSignedIn: false, openLogin: () => undefined });
    const impostor = make('UserAccountPlugin', true);

    expect(() => impostor.register('account', { isSignedIn: true, openLogin: () => undefined })).toThrow();
    expect(() => impostor.register('UserAccountPlugin/stats', {})).toThrow(/another plugin instance/u);
    expect(publicApi.getCapability('account')?.isSignedIn).toBe(false);
  });

  it('a duplicate id is refused at registration', () => {
    PluginRegistry.addPlugin(make('DuplicatePlugin'));
    expect(() => PluginRegistry.addPlugin(make('DuplicatePlugin', true))).toThrow(/already registered/u);
  });

  it('a first-party plugin cannot provide a key declared for another plugin', () => {
    const other = make('NotTheAccountPlugin');

    PluginRegistry.addPlugin(other);
    expect(() => other.register('account', { isSignedIn: true, openLogin: () => undefined })).toThrow(/only be provided by|may be provided only by/u);
  });

  it('the declared first-party plugin registers once; a second registration from the same scope throws', () => {
    const real = make('UserAccountPlugin');

    PluginRegistry.addPlugin(real);
    real.register('account', { isSignedIn: false, openLogin: () => undefined });
    expect(publicApi.getCapability('account')?.isSignedIn).toBe(false);
    expect(() => real.register('account', { isSignedIn: true, openLogin: () => undefined })).toThrow(/already registered/u);
    expect(publicApi.getCapability('account')?.isSignedIn).toBe(false);
  });

  it('a community plugin may register keys under its own id, once, and the owner is its own scope', () => {
    const mine = make('MyPlugin', true);

    PluginRegistry.addPlugin(mine);
    mine.register('MyPlugin/stats', { count: 3, list: [1, 2] });
    const entries = publicApi.getCapabilityEntries('MyPlugin/stats' as never);

    expect(entries.map((e) => e.ownerId)).toEqual(['MyPlugin']);
    expect(() => mine.register('MyPlugin/stats', {})).toThrow(/already registered/u);
    expect(() => mine.register('MyPlugin/', {})).toThrow();
  });

  it('providers are deep-frozen: a consumer cannot mutate a member or a nested list', () => {
    const mine = make('MyPlugin', true);

    PluginRegistry.addPlugin(mine);
    mine.register('MyPlugin/stats', { nested: { list: [1] }, run: () => 1 });
    const view = publicApi.getCapability('MyPlugin/stats' as never) as unknown as { nested: { list: number[] }; run: unknown };

    expect(() => {
      view.run = () => 2;
    }).toThrow(TypeError);
    expect(() => view.nested.list.push(2)).toThrow(TypeError);
    expect(() => {
      view.nested.list = [];
    }).toThrow(TypeError);
  });

  it('after the owner is destroyed the capability is absent and a held reference throws', () => {
    const mine = make('MyPlugin', true);

    PluginRegistry.addPlugin(mine);
    mine.register('MyPlugin/stats', { count: 3, run: () => 'ran' });
    const held = publicApi.getCapability('MyPlugin/stats' as never) as unknown as { count: number; run: () => string };

    expect(held.run()).toBe('ran');
    mine.destroy();
    expect(publicApi.getCapability('MyPlugin/stats' as never)).toBeUndefined();
    expect(() => held.run()).toThrow(PluginApiUnavailableError);
    expect(() => held.count).toThrow(PluginApiUnavailableError);
  });

  it('the account view offers no identity and no key members', () => {
    const real = make('UserAccountPlugin');

    PluginRegistry.addPlugin(real);
    real.register('account', { isSignedIn: true, openLogin: () => undefined });
    const keys = Object.keys(publicApi.getCapability('account') as object).sort();

    expect(keys).toEqual(['isSignedIn', 'openLogin']);
  });
});

describe('hostile plugin: building its own scope', () => {
  it('a scope made with new cannot register a host key, even under a first-party owner id', async () => {
    const { PluginScope } = await import('@app/engine/plugins/plugin-scope');
    const forged = new PluginScope('UserAccountPlugin', false);

    expect(() => forged.provideCapability('account' as never, { isSignedIn: true, openLogin: () => undefined })).toThrow(/created by the host/u);
    expect(publicApi.getCapability('account')).toBeUndefined();
  });
});
