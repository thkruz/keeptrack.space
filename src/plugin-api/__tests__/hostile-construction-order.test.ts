/**
 * Hostile-plugin tests, topic: construction order and the login-gate flag. A community class is marked before its
 * constructor and field initializers run, and plugin code cannot write `isLoginRequired`.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { PluginDescriptor } from '@app/plugins/plugin-descriptor';
import { externalPluginManifest, externalPluginMeta } from '@app/plugins/plugin-manifest.external.generated';
import { PluginManager } from '@app/plugins/plugins';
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
  externalPluginMeta[key] = { packageName: key, version: '1.0.0', repoUrl: '', description: '', engine: '*', commit: '', compatible: true, pluginApi: '^2.0.0' };
};

describe('hostile plugin: construction order and gate flag', () => {
  let victim: Victim;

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

    expect(new Friend().mate).toBe(victim);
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

    externalPluginMeta.Community = { packageName: 'community', version: '1.0.0', repoUrl: '', description: '', engine: '*', commit: '', compatible: true, pluginApi: '^2.0.0' };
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
