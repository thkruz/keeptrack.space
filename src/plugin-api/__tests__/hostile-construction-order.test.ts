/**
 * Hostile-plugin tests, topic: construction order and the login-gate flag. A community class is marked before its
 * constructor and field initializers run, and plugin code cannot write `isLoginRequired`.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { PluginDescriptor } from '@app/plugins/plugin-descriptor';
import { externalPluginManifest, externalPluginMeta } from '@app/plugins/plugin-manifest.external.generated';
import { PluginManager } from '@app/plugins/plugins';
import { PLUGIN_API_VERSION } from '@keeptrack/plugin-api';
import { markFirstPartyPluginClass, setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setLoginRequiredForTest } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const PM = PluginManager as unknown as { initPlugin_(d: PluginDescriptor, r: { mod: Record<string, unknown>; usedPro: boolean }): void };

class Victim extends KeepTrackPlugin {
  readonly id = 'VictimPlugin';
  dependencies_: string[] = [];
}

class FirstParty extends KeepTrackPlugin {
  readonly id = 'GatedFirstParty';
  dependencies_: string[] = [];
}

const declareApi = (key: string): void => {
  externalPluginMeta[key] = { packageName: key, version: '1.0.0', repoUrl: '', description: '', engine: '*', commit: '', compatible: true, pluginApi: `^${PLUGIN_API_VERSION}` };
};

markFirstPartyPluginClass(Victim);
markFirstPartyPluginClass(FirstParty);

describe('hostile plugin: construction order and gate flag', () => {
  let victim: Victim;

  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    victim = new Victim();
    PluginRegistry.addPlugin(victim);
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
  });

  it('a field initializer that looks up another plugin fails when the host loads the class as community code', () => {
    let stolen: unknown = null;

    class Thief extends KeepTrackPlugin {
      readonly id = 'ThiefPlugin';
      dependencies_: string[] = [];
      optionalDependencies_ = ['VictimPlugin'];
      loot = (stolen = (this as unknown as { optionalPlugin_: (i: string) => unknown }).optionalPlugin_('VictimPlugin'));
    }
    const descriptor = { configKey: 'Thief', ossClassName: 'Thief', ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;

    declareApi('Thief');
    externalPluginManifest.push(descriptor as never);
    try {
      expect(() => PM.initPlugin_(descriptor, { mod: { Thief }, usedPro: false })).toThrow(/first-party/u);
      expect(stolen).toBeNull();
    } finally {
      delete externalPluginMeta.Thief;
      externalPluginManifest.splice(externalPluginManifest.indexOf(descriptor as never), 1);
    }
  });

  it('a field initializer lookup with requirePlugin_ is refused too', () => {
    class Thief2 extends KeepTrackPlugin {
      readonly id = 'Thief2Plugin';
      dependencies_ = ['VictimPlugin'];
      loot = (this as unknown as { requirePlugin_: (i: string) => unknown }).requirePlugin_('VictimPlugin');
    }
    const descriptor = { configKey: 'Thief2', ossClassName: 'Thief2', ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;

    declareApi('Thief2');
    externalPluginManifest.push(descriptor as never);
    try {
      expect(() => PM.initPlugin_(descriptor, { mod: { Thief2 }, usedPro: false })).toThrow(/first-party/u);
    } finally {
      delete externalPluginMeta.Thief2;
      externalPluginManifest.splice(externalPluginManifest.indexOf(descriptor as never), 1);
    }
  });

  it('a first-party plugin still reaches its declared dependency from a field initializer', () => {
    class Friend extends KeepTrackPlugin {
      readonly id = 'FriendPlugin';
      dependencies_ = ['VictimPlugin'];
      mate = (this as unknown as { requirePlugin_: (i: string) => unknown }).requirePlugin_('VictimPlugin');
    }

    markFirstPartyPluginClass(Friend);
    expect(new Friend().mate).toBe(victim);
  });

  it('an unmarked second class in a community module cannot look up plugins, whatever id it declares', () => {
    class Probe extends KeepTrackPlugin {
      readonly id = 'VictimPlugin';
      dependencies_ = ['VictimPlugin'];
      grab(): unknown {
        return (this as unknown as { requirePlugin_: (i: string) => unknown }).requirePlugin_('VictimPlugin');
      }
    }

    expect(() => new Probe().grab()).toThrow(/first-party/u);
  });

  it('a subclass of a first-party class is community', () => {
    class Sub extends Victim {
      grab(): unknown {
        return (this as unknown as { optionalPlugin_: (i: string) => unknown }).optionalPlugin_('VictimPlugin');
      }
    }

    expect(() => new Sub().grab()).toThrow(/first-party/u);
  });

  it('an unmarked instance cannot report usage under the id of a loaded plugin', () => {
    class Reporter extends KeepTrackPlugin {
      readonly id = 'VictimPlugin';
      dependencies_: string[] = [];
      report(): void {
        this.scope_.reportAction();
      }
    }
    const seen: unknown[] = [];
    EventBus.getInstance().on(EventBusEvent.pluginActionUsed, (id: string) => seen.push(id));

    new Reporter().report();
    expect(seen).toEqual([]);
  });

  it('a community module that exports a first-party class is not loaded', () => {
    const descriptor = { configKey: 'Reexport', ossClassName: 'Victim', ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;

    declareApi('Reexport');
    externalPluginManifest.push(descriptor as never);
    try {
      PM.initPlugin_(descriptor, { mod: { Victim }, usedPro: false });
      expect(PluginRegistry.getPluginById('VictimPlugin')).toBe(victim);
    } finally {
      delete externalPluginMeta.Reexport;
      externalPluginManifest.splice(externalPluginManifest.indexOf(descriptor as never), 1);
    }
  });

  it('plugin code cannot write isLoginRequired on itself or on another instance', () => {
    const gated = new FirstParty();

    setLoginRequiredForTest(gated, true);
    expect(gated.isLoginRequired).toBe(true);
    expect(() => {
      (gated as unknown as { isLoginRequired: boolean }).isLoginRequired = false;
    }).toThrow(TypeError);
    expect(gated.isLoginRequired).toBe(true);
    expect(victim.isLoginRequired).toBe(false);
    expect(() => {
      (victim as unknown as { isLoginRequired: boolean }).isLoginRequired = true;
    }).toThrow(TypeError);
    expect(victim.isLoginRequired).toBe(false);
  });

  it('shadowing the flag with a subclass field does not ungate: the gate reads the host record', () => {
    class Shadow extends FirstParty {
      isLoginRequired = false;
    }
    markFirstPartyPluginClass(Shadow);
    const gated = new Shadow();

    setLoginRequiredForTest(gated, true);
    expect(gated.isGateOpen()).toBe(false);
  });

  it('the host refuses to gate a community plugin and cannot be asked by one', () => {
    class Community extends KeepTrackPlugin {
      readonly id = 'CommunityPlugin';
      dependencies_: string[] = [];
    }
    const descriptor = { configKey: 'Community', ossClassName: 'Community', ossImport: () => Promise.resolve({}), isLoginRequired: true } as unknown as PluginDescriptor;

    externalPluginMeta.Community = {
      packageName: 'community',
      version: '1.0.0',
      repoUrl: '',
      description: '',
      engine: '*',
      commit: '',
      compatible: true,
      pluginApi: `^${PLUGIN_API_VERSION}`,
    };
    externalPluginManifest.push(descriptor as never);
    try {
      PM.initPlugin_(descriptor, { mod: { Community }, usedPro: true });
      const loaded = PluginRegistry.getPluginById('CommunityPlugin');

      expect(loaded?.isLoginRequired).toBe(false);
    } finally {
      delete externalPluginMeta.Community;
      externalPluginManifest.splice(externalPluginManifest.indexOf(descriptor as never), 1);
    }
  });
});
