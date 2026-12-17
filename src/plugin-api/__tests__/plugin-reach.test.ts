import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { markCommunityPlugin } from '@app/engine/plugins/plugin-access';
import * as publicApi from '@keeptrack/plugin-api';
import * as internalApi from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';

class AccountLike extends KeepTrackPlugin {
  readonly id = 'UserAccountPlugin';
  dependencies_: string[] = [];
  accessToken = 'secret-token';
  logout = (): void => undefined;
}

class Caller extends KeepTrackPlugin {
  readonly id = 'CallerPlugin';
  dependencies_: string[] = ['UserAccountPlugin'];
  optionalDependencies_: string[] = ['UserAccountPlugin'];
  require(id: string): unknown {
    return (this as unknown as { requirePlugin_: (i: string) => unknown }).requirePlugin_(id);
  }
  optional(id: string): unknown {
    return (this as unknown as { optionalPlugin_: (i: string) => unknown }).optionalPlugin_(id);
  }
}

describe('plugin instances are not reachable from the public entry', () => {
  let account: AccountLike;

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    account = new AccountLike();
    PluginRegistry.addPlugin(account);
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
  });

  it('getPlugin is gone from the public entry and the keepTrackApi object, and lives on /internal', () => {
    expect('getPlugin' in publicApi).toBe(false);
    expect('getPlugin' in (publicApi.keepTrackApi as object)).toBe(false);
    expect('getFirstPartyPlugin' in internalApi).toBe(true);
    expect((internalApi.getFirstPartyPlugin('UserAccountPlugin') as unknown as AccountLike).accessToken).toBe('secret-token');
  });

  it('getLoadedPlugins returns frozen descriptors without instances or members', () => {
    const list = publicApi.getLoadedPlugins();

    expect(Object.isFrozen(list)).toBe(true);
    const entry = list.find((p) => p.id === 'UserAccountPlugin')!;

    expect(Object.isFrozen(entry)).toBe(true);
    expect(entry).not.toBeInstanceOf(KeepTrackPlugin);
    expect(Object.keys(entry).sort()).toEqual(['enabled', 'id', 'name', 'state']);
    expect((entry as unknown as Record<string, unknown>).accessToken).toBeUndefined();
    expect((entry as unknown as Record<string, unknown>).logout).toBeUndefined();
  });

  it('isPluginLoaded answers by id', () => {
    expect(publicApi.isPluginLoaded('UserAccountPlugin')).toBe(true);
    expect(publicApi.isPluginLoaded('NotAPlugin')).toBe(false);
  });

  it('a community plugin cannot reach another plugin through requirePlugin_ or optionalPlugin_', () => {
    const community = new Caller();

    markCommunityPlugin(community);
    expect(() => community.require('UserAccountPlugin')).toThrow(/first-party/u);
    expect(() => community.optional('UserAccountPlugin')).toThrow(/first-party/u);
  });

  it('a first-party plugin still gets its declared dependency', () => {
    const first = new Caller();

    expect((first.require('UserAccountPlugin') as AccountLike).accessToken).toBe('secret-token');
    expect(first.optional('UserAccountPlugin')).toBe(account);
  });
});
