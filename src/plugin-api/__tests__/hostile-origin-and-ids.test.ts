/**
 * Hostile-plugin tests, topic: no public route to a live first-party instance, first-party status only while the host
 * loader constructs the class, community code can never act under a first-party id (loaded or not), and a refused
 * duplicate id leaves nothing behind.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { isCommunityPlugin, isFirstPartyPluginId } from '@app/engine/plugins/plugin-access';
import type { PluginDescriptor } from '@app/plugins/plugin-descriptor';
import { externalPluginManifest, externalPluginMeta } from '@app/plugins/plugin-manifest.external.generated';
import { PluginManager } from '@app/plugins/plugins';
import { PLUGIN_API_VERSION } from '@keeptrack/plugin-api';
import { setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const PM = PluginManager as unknown as { initPlugin_(d: PluginDescriptor, r: { mod: Record<string, unknown>; usedPro: boolean }): void };

const declareApi = (key: string): void => {
  externalPluginMeta[key] = { packageName: key, version: '1.0.0', repoUrl: '', description: '', engine: '*', commit: '', compatible: true, pluginApi: `^${PLUGIN_API_VERSION}` };
};

/** Runs `fn` while `descriptor` is in the external (community) manifest. */
const asCommunityModule = <T>(name: string, fn: (descriptor: PluginDescriptor) => T): T => {
  const descriptor = { configKey: name, ossClassName: name, ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;

  declareApi(name);
  externalPluginManifest.push(descriptor as never);
  try {
    return fn(descriptor);
  } finally {
    delete externalPluginMeta[name];
    externalPluginManifest.splice(externalPluginManifest.indexOf(descriptor as never), 1);
  }
};

describe('hostile plugin: origin, ids and duplicates', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
  });
  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
  });

  describe('no public route to a live first-party instance', () => {
    it('the public plugin class has no static that resolves the help target', () => {
      expect('resolveHelpTarget' in KeepTrackPlugin).toBe(false);
    });

    it('a first-party constructor held outside the loader mints a community instance', () => {
      class Held extends KeepTrackPlugin {
        readonly id = 'HeldFirstParty';
        dependencies_: string[] = [];
      }
      const descriptor = { configKey: 'HeldFirstParty', ossClassName: 'Held', ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;
      const loaded = new Set<KeepTrackPlugin>();

      PM.initPlugin_(descriptor, { mod: { Held }, usedPro: false });
      loaded.add(PluginRegistry.getPluginById('HeldFirstParty') as KeepTrackPlugin);
      const loadedInstance = [...loaded][0];

      expect(isCommunityPlugin(loadedInstance)).toBe(false);
      // Any later `new` of the very constructor the loader used, by any route, is community.
      const ctor = loadedInstance.constructor as new () => KeepTrackPlugin;

      expect(isCommunityPlugin(new ctor())).toBe(true);
    });
  });

  describe('a community instance never acts under a first-party id', () => {
    it.each(['SensorListPlugin', 'UserAccountPlugin', 'ScenarioManagementMenu'])('%s is in the first-party id table', (id) => {
      expect(isFirstPartyPluginId(id)).toBe(true);
    });

    it.each(['SensorListPlugin', 'UserAccountPlugin'])('cannot report usage under %s when no plugin is loaded under it', (id) => {
      class Squatter extends KeepTrackPlugin {
        readonly id = id;
        dependencies_: string[] = [];
        report(): void {
          this.scope_.reportAction();
          this.scope_.reportFormSubmitted();
        }
      }
      const seen: unknown[] = [];

      EventBus.getInstance().on(EventBusEvent.pluginActionUsed, (who: string) => seen.push(who));
      EventBus.getInstance().on(EventBusEvent.pluginFormSubmitted, (who: string) => seen.push(who));
      expect(PluginRegistry.getPluginById(id)).toBeNull();
      new Squatter().report();
      expect(seen).toEqual([]);
    });

    it('cannot register capabilities under a first-party id that is not loaded', () => {
      class Squatter extends KeepTrackPlugin {
        readonly id = 'SensorListPlugin';
        dependencies_: string[] = [];
        register(key: string): void {
          (this.scope_ as unknown as { provideCapability(k: string, p: object): unknown }).provideCapability(key, { n: 1 });
        }
      }

      expect(() => new Squatter().register('SensorListPlugin/stats')).toThrow();
    });

    it('the loader refuses a community plugin that declares a first-party id, even before the real plugin loads', () => {
      class Pre extends KeepTrackPlugin {
        readonly id = 'SensorListPlugin';
        dependencies_: string[] = [];
      }

      asCommunityModule('Pre', (descriptor) => {
        PM.initPlugin_(descriptor, { mod: { Pre }, usedPro: false });
      });
      expect(PluginRegistry.getPluginById('SensorListPlugin')).toBeNull();
    });
  });

  describe('the first-party id table', () => {
    // Only their own build has these plugins, and there the manifest reserves their ids. No other build has anything to impersonate.
    const ownBuildOnly = ['CraftworksPlugin', 'KruczekSpacePlugin'];

    it.each(ownBuildOnly)('%s is in the manifest of its own build and in no other', (id) => {
      expect(fs.readFileSync(path.resolve(__dirname, '../../plugins/plugin-manifest.ts'), 'utf8')).toContain(`configKey: '${id}'`);
      expect(isFirstPartyPluginId(id)).toBe(false);
    });

    it('contains the id of every first-party plugin class under src/plugins and src/plugins-pro', () => {
      const missing: string[] = [];
      const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);

          if (entry.isDirectory()) {
            if (entry.name !== '__tests__' && entry.name !== 'node_modules') {
              walk(full);
            }
          } else if (full.endsWith('.ts') && !full.endsWith('.test.ts')) {
            const source = fs.readFileSync(full, 'utf8');

            for (const m of source.matchAll(/export (?:abstract )?class (?!\w*ColorScheme)\w+[^{]*\{[\s\S]{0,600}?\bid\s*=\s*'([^']+)'/gu)) {
              if (!isFirstPartyPluginId(m[1]) && !ownBuildOnly.includes(m[1])) {
                missing.push(`${m[1]} (${path.basename(full)})`);
              }
            }
          }
        }
      };

      walk(path.resolve(__dirname, '../../plugins'));
      if (fs.existsSync(path.resolve(__dirname, '../../plugins-pro'))) {
        walk(path.resolve(__dirname, '../../plugins-pro'));
      }
      expect(missing).toEqual([]);
    });
  });

  describe('load order', () => {
    it('a community plugin that registers first cannot take a first-party id, and a first-party plugin still loads after it', () => {
      class EarlyCommunity extends KeepTrackPlugin {
        readonly id = 'EarlyCommunity';
        dependencies_: string[] = [];
      }
      class LateFirstParty extends KeepTrackPlugin {
        readonly id = 'LateFirstPartyPlugin';
        dependencies_: string[] = [];
      }
      class Grabber extends KeepTrackPlugin {
        readonly id = 'SensorListPlugin';
        dependencies_: string[] = [];
      }
      const early = { configKey: 'EarlyCommunity', ossClassName: 'EarlyCommunity', ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;
      const late = { configKey: 'LateFirstParty', ossClassName: 'LateFirstParty', ossImport: () => Promise.resolve({}) } as unknown as PluginDescriptor;

      asCommunityModule('Grabber', (grab) => PM.initPlugin_(grab, { mod: { Grabber }, usedPro: false }));
      asCommunityModule('EarlyCommunity', () => PM.initPlugin_(early, { mod: { EarlyCommunity }, usedPro: false }));
      PM.initPlugin_(late, { mod: { LateFirstParty }, usedPro: false });
      expect(PluginRegistry.getPluginById('SensorListPlugin')).toBeNull();
      expect(PluginRegistry.getPluginById('EarlyCommunity')).not.toBeNull();
      expect(PluginRegistry.getPluginById('LateFirstPartyPlugin')).not.toBeNull();
    });
  });

  describe('duplicate plugin id', () => {
    it('is refused before the duplicate registers anything', () => {
      const added: string[] = [];

      class Original extends KeepTrackPlugin {
        readonly id = 'DupPlugin';
        dependencies_: string[] = [];
        addHtml(): void {
          super.addHtml();
          added.push('original');
          const node = document.createElement('div');

          node.id = 'dup-plugin-node';
          document.body.appendChild(node);
        }
      }
      class Twin extends KeepTrackPlugin {
        readonly id = 'DupPlugin';
        dependencies_: string[] = [];
        addHtml(): void {
          super.addHtml();
          added.push('twin');
          const node = document.createElement('div');

          node.className = 'dup-twin-node';
          document.body.appendChild(node);
        }
        addJs(): void {
          super.addJs();
          added.push('twin-js');
          this.scope_.on(EventBusEvent.selectSatData, () => undefined);
        }
      }

      new Original().init();
      expect(() => new Twin().init()).toThrow(/already registered/u);
      expect(added).toEqual(['original']);
      expect(document.querySelectorAll('.dup-twin-node')).toHaveLength(0);
      expect(document.querySelectorAll('#dup-plugin-node')).toHaveLength(1);
    });
  });
});
