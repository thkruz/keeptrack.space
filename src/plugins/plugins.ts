import { CAPABILITY_KEY_TABLE } from '@app/plugin-api/capability-keys';
import { PLUGIN_API_VERSION } from '@app/plugin-api/version';
import {
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getEl,
  isThisNode,
  KeepTrackPlugin,
  type KeepTrackPluginsConfiguration,
  ToastMsgType,
  type TranslationKey,
  t7e,
  toast,
} from '@keeptrack/plugin-api';
import {
  checkDeclaredPluginApi,
  constructFirstPartyPlugin,
  HostEventBus,
  isFirstPartyPluginClass,
  isFirstPartyPluginId,
  markCommunityPlugin,
  markCommunityPluginClass,
  registerFirstPartyPluginIds,
  setPluginLoginRequired,
} from '@keeptrack/plugin-api/internal';
import type { PluginDescriptor } from './plugin-descriptor';
import { pluginManifest } from './plugin-manifest';
import { externalPluginManifest, externalPluginMeta } from './plugin-manifest.external.generated';
import { isSantaFlight, mountSantaFlightControls } from './santa-flight/santa-flight';

// A shared Santa flight needs the sleigh, its readout and the scenery. Leave the stored configuration intact.
const SANTA_FLIGHT_PLUGINS = new Set(['SantaTrackerPlugin', 'SatInfoBoxCore', 'ThemeSwitcher', 'TiledEarth', 'EarthAtmosphere', 'StarsPlugin']);

/** First-party plugin ids that differ from the exported class name. */
const FIRST_PARTY_IDS_BY_OTHER_NAME = ['OfflineBundle', 'ScenarioManagementMenu', 'modal-email-updates', 'modal-login', 'modal-new-password', 'modal-profile'];

/**
 * Every first-party plugin id, enabled or not, loaded or not: from the first-party table, not from what is loaded.
 * The manifest also holds the installed community plugins, which must keep their own ids.
 */
registerFirstPartyPluginIds([
  ...FIRST_PARTY_IDS_BY_OTHER_NAME,
  ...pluginManifest
    .filter((d) => !externalPluginManifest.includes(d))
    .flatMap((d) => [d.configKey, d.ossClassName, d.proClassName].filter((n): n is string => typeof n === 'string')),
  ...Object.values(CAPABILITY_KEY_TABLE).flatMap((owners) => (Array.isArray(owners) ? (owners as string[]) : [])),
]);

interface ResolvedPlugin {
  mod: Record<string, unknown>;
  usedPro: boolean;
}

/** Where users can learn more about KeepTrack Pro. Matches the URL the README references. */
const LEARN_MORE_URL = 'https://keeptrack.space';

/** Plugin load-failure toasts live in the Plugin Manager's locale namespace. */
const loaderMsg_ = (key: string): string => t7e(`plugins.PluginManagerPlugin.loader.${key}` as TranslationKey);

export class PluginManager {
  /**
   * Download a plugin module without initializing it.
   * Tries the pro import first when IS_PRO=true, falls back to OSS.
   */
  private static async resolveModule_(descriptor: PluginDescriptor): Promise<ResolvedPlugin | null> {
    // A community plugin's declared Plugin API range is judged before its code is downloaded or evaluated.
    if (externalPluginManifest.includes(descriptor) && !PluginManager.admitDeclaredApi_(descriptor)) {
      return null;
    }

    if (__IS_PRO__ && descriptor.proImport) {
      try {
        return { mod: await descriptor.proImport(), usedPro: true };
      } catch (e) {
        // Fall through to OSS below; this block only explains what happened.
        const consequence = descriptor.ossImport ? loaderMsg_('consequenceFallback') : loaderMsg_('consequenceUnavailable');

        errorManagerInstance.warn(
          loaderMsg_('proFailed')
            .replace('{plugin}', () => descriptor.configKey)
            .replace('{error}', () => (e as Error).message)
            .replace('{consequence}', () => consequence)
            .replace('{url}', () => LEARN_MORE_URL)
        );
      }
    }

    if (!descriptor.ossImport) {
      return null;
    }

    return { mod: await descriptor.ossImport(), usedPro: false };
  }

  /**
   * Explain, once, which enabled Pro-only plugins were skipped because this build
   * does not include KeepTrack Pro. That is the normal, expected state for the
   * open-source build (the same stance scripts/pro.ts takes for the Pro tooling),
   * so this is an informational console message rather than a warning or toast.
   */
  private static explainSkippedProPlugins_(descriptors: PluginDescriptor[], resolvedModules: (ResolvedPlugin | null)[]): void {
    const skippedProFeatures = descriptors
      .filter(
        (descriptor, i) =>
          resolvedModules[i] === null &&
          !descriptor.ossImport &&
          // proImport is undefined in builds without Pro (compile-time ternary in the
          // manifest), so proClassName is what still identifies a Pro-only descriptor.
          // When proImport IS defined, the resolver's catch already warned about it.
          !descriptor.proImport &&
          descriptor.proClassName
      )
      .map((descriptor) => descriptor.configKey);

    if (skippedProFeatures.length === 0) {
      return;
    }

    // Console output stays English by design (developer diagnostics, not a toast).
    // eslint-disable-next-line no-console
    console.info(
      `KeepTrack: ${skippedProFeatures.length} ${skippedProFeatures.length === 1 ? 'plugin is' : 'plugins are'} part of KeepTrack Pro and not included in this open-source build: ` +
        `${skippedProFeatures.join(', ')}. The app runs normally without them. Learn more at ${LEARN_MORE_URL}.`
    );
  }

  /**
   * Instantiate and initialize a plugin from an already-resolved module.
   */
  /**
   * Compare the Plugin API range a community plugin declares with this host's API version. A plugin that declares
   * none, an unreadable range or a different major is refused: it is logged and shown to the user by name, and the app
   * carries on without it. A newer minor is accepted with a console warning. The verdict is remembered per plugin and
   * range, so the check before download and the check at registration report once.
   */
  private static admitDeclaredApi_(descriptor: PluginDescriptor): boolean {
    const declared = externalPluginMeta[descriptor.configKey]?.pluginApi;
    const cacheKey = `${descriptor.configKey}|${String(declared)}`;
    const known = PluginManager.apiVerdicts_.get(cacheKey);

    if (typeof known === 'boolean') {
      return known;
    }
    const verdict = checkDeclaredPluginApi(declared, PLUGIN_API_VERSION);
    const admitted = verdict === 'match' || verdict === 'minor-ahead';

    PluginManager.apiVerdicts_.set(cacheKey, admitted);
    if (verdict === 'match') {
      return true;
    }
    if (verdict === 'minor-ahead') {
      console.warn(
        `KeepTrack: plugin "${descriptor.configKey}" declares Plugin API ${declared} and this build provides ${PLUGIN_API_VERSION}; it may use exports this build lacks.`
      );

      return true;
    }
    const key = verdict === 'missing' ? 'apiMissing' : verdict === 'invalid' ? 'apiInvalid' : 'apiMismatch';
    const message = loaderMsg_(key)
      .replace('{plugin}', () => descriptor.configKey)
      .replace('{range}', () => String(declared))
      .replace('{version}', () => PLUGIN_API_VERSION);

    // Console output stays English by design (developer diagnostics); the toast is localized.
    console.error(
      `KeepTrack: plugin "${descriptor.configKey}" was not loaded: ${verdict === 'missing' ? 'it declares no Plugin API range' : `Plugin API ${declared} does not match ${PLUGIN_API_VERSION}`}.`
    );
    PluginManager.noticeRefusedPlugin_(message);

    return false;
  }

  private static readonly apiVerdicts_ = new Map<string, boolean>();

  /** Show the refusal to the user once the UI exists (a toast now, or after the UI is ready). */
  private static noticeRefusedPlugin_(message: string): void {
    const show = (): void => {
      try {
        toast(message, ToastMsgType.caution, true);
      } catch {
        // No UI in this context; the console error already names the plugin.
      }
    };

    EventBus.getInstance().once(EventBusEvent.uiManagerFinal, show);
  }

  private static initPlugin_(descriptor: PluginDescriptor, resolved: ResolvedPlugin): void {
    const className = resolved.usedPro ? (descriptor.proClassName ?? descriptor.ossClassName) : descriptor.ossClassName;

    if (!className) {
      return;
    }

    const isCommunity = externalPluginManifest.includes(descriptor);

    if (isCommunity && !PluginManager.admitDeclaredApi_(descriptor)) {
      return;
    }

    const PluginClass = resolved.mod[className] as new () => KeepTrackPlugin;

    // Origin comes from the table the module was loaded from, never from the class name: only a class resolved from the
    // first-party table is first-party, and a community module that exports one is refused.
    if (isCommunity) {
      if (isFirstPartyPluginClass(PluginClass)) {
        errorManagerInstance.warn(`Community plugin ${descriptor.configKey} names a first-party class and was not loaded.`);

        return;
      }
      markCommunityPluginClass(PluginClass);
    }
    const plugin = isCommunity ? new PluginClass() : constructFirstPartyPlugin(PluginClass);

    if (isCommunity) {
      markCommunityPlugin(plugin);
      if (isFirstPartyPluginId(plugin.id)) {
        errorManagerInstance.warn(`Community plugin ${descriptor.configKey} declares the first-party id ${plugin.id} and was not loaded.`);

        return;
      }
    }

    if (descriptor.isLoginRequired && resolved.usedPro) {
      setPluginLoginRequired(plugin, true);
    }

    plugin.init();
  }

  private static selectEnabledDescriptors_(plugins: KeepTrackPluginsConfiguration, santaFlight = isSantaFlight(plugins)): PluginDescriptor[] {
    const enabledDescriptors: PluginDescriptor[] = [];

    for (const descriptor of pluginManifest) {
      const config = descriptor.alwaysEnabled ? { enabled: true } : (plugins as Record<string, { enabled: boolean } | undefined>)[descriptor.configKey];

      if (santaFlight && !descriptor.alwaysEnabled && !SANTA_FLIGHT_PLUGINS.has(descriptor.configKey)) {
        continue;
      }
      if (config?.enabled) {
        enabledDescriptors.push(descriptor);
      }
    }

    return enabledDescriptors;
  }

  private static initResolvedPlugins_(enabledDescriptors: PluginDescriptor[], resolvedModules: (ResolvedPlugin | null)[]): void {
    for (let i = 0; i < enabledDescriptors.length; i++) {
      const resolved = resolvedModules[i];

      if (!resolved) {
        continue;
      }

      try {
        PluginManager.initPlugin_(enabledDescriptors[i], resolved);
      } catch (e) {
        errorManagerInstance.warn(
          loaderMsg_('initFailed')
            .replace('{plugin}', () => enabledDescriptors[i].configKey)
            .replace('{error}', () => (e as Error).message)
        );
      }
    }
  }

  async loadPlugins(plugins: KeepTrackPluginsConfiguration): Promise<void> {
    if (isThisNode()) {
      // Don't load plugins when running Jest in Node environment
      return;
    }

    plugins ??= <KeepTrackPluginsConfiguration>{};
    try {
      // Build list of enabled descriptors
      const enabledDescriptors = PluginManager.selectEnabledDescriptors_(plugins);

      // Phase 1: Download all plugin modules in parallel
      const resolvedModules = await Promise.all(
        enabledDescriptors.map((descriptor) =>
          PluginManager.resolveModule_(descriptor).catch((e) => {
            errorManagerInstance.warn(
              loaderMsg_('downloadFailed')
                .replace('{plugin}', () => descriptor.configKey)
                .replace('{error}', () => (e as Error).message)
            );

            return null;
          })
        )
      );

      PluginManager.explainSkippedProPlugins_(enabledDescriptors, resolvedModules);

      // Phase 2: Initialize sequentially in manifest order (preserves dependency checks)
      PluginManager.initResolvedPlugins_(enabledDescriptors, resolvedModules);

      if (!plugins.TopMenu) {
        // Set --nav-bar-height of :root to 0px if topMenu is not enabled and ensure it overrides any other value
        document.documentElement.style.setProperty('--nav-bar-height', '0px');
      }

      // Load any settings from local storage after all plugins are loaded
      HostEventBus.getInstance().emit(EventBusEvent.loadSettings);

      EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
        this.uiManagerFinal_();
        KeepTrackPlugin.hideUnusedMenuModes();
        if (isSantaFlight(plugins)) {
          mountSantaFlightControls();
        }
      });
    } catch (e) {
      errorManagerInstance.info(loaderMsg_('stoppedEarly').replace('{error}', () => (e as Error).message));
    }
  }

  private uiManagerFinal_(): void {
    const bicDom = getEl('bottom-icons-container');

    if (bicDom) {
      const bottomHeight = bicDom.offsetHeight;

      document.documentElement.style.setProperty('--bottom-menu-height', `${bottomHeight}px`);
    } else {
      document.documentElement.style.setProperty('--bottom-menu-height', '0px');
    }
  }
}
