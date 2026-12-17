import type { Sgp4Wasm, Sgp4XpWasm } from '@ootk/src/main';
import type { CatalogManager } from './app/data/catalog-manager';
import type { GroupsManager } from './app/data/groups-manager';
import type { OrbitManager } from './app/rendering/orbit-manager';
import type { SensorMath } from './app/sensors/sensor-math';
import type { SensorManager } from './app/sensors/sensorManager';
import type { HoverManager } from './app/ui/hover-manager';
import type { UiManager } from './app/ui/ui-manager';
import type { SoundManager } from './engine/audio/sound-manager';
import type { Camera } from './engine/camera/camera';
import { Container } from './engine/core/container';
import { Singletons, type ToastAction, type ToastMsgType } from './engine/core/interfaces';
import { PluginRegistry } from './engine/core/plugin-registry';
import type { Scene } from './engine/core/scene';
import { ServiceLocator } from './engine/core/service-locator';
import type { TimeManager } from './engine/core/time-manager';
import { EventBus } from './engine/events/event-bus';
import type { InputManager } from './engine/input/input-manager';
import type { SatMath } from './engine/math/sat-math';
import { KeepTrackPlugin } from './engine/plugins/base-plugin';
import type { ColorSchemeManager } from './engine/rendering/color-scheme-manager';
import type { DotsManager } from './engine/rendering/dots-manager';
import type { LineManager } from './engine/rendering/line-manager';
import type { MeshManager } from './engine/rendering/mesh-manager';
import type { SatLabelManager } from './engine/rendering/sat-label-manager';
import type { ViewportManager } from './engine/rendering/viewport-manager';
import type { WebGLRenderer } from './engine/rendering/webgl-renderer';
import { errorManagerInstance } from './engine/utils/errorManager';
import { copyTsvToClipboard, saveCsv, saveVariable, saveXlsx } from './engine/utils/saveVariable';
import type { SettingsManager } from './settings/settings';

declare global {
  interface Window {
    settingsManager: SettingsManager;
    gremlins: unknown;
    randomizer: unknown;
    // eslint-disable-next-line no-use-before-define
    keepTrackApi: PublicKeepTrackApi;
    dataLayer?: unknown[]; // For Google Tag Manager / gtag
    _numeric: unknown;
    satellite: SatMath;
  }
}

export class KeepTrackApi {
  // UI related methods
  toast(toastText: string, type: ToastMsgType, isLong = false, action?: ToastAction) {
    const uiManagerInstance = ServiceLocator.getUiManager();

    if (!uiManagerInstance) {
      errorManagerInstance.warn(toastText);

      return;
    }

    uiManagerInstance.toast(toastText, type, isLong, action);
  }

  // Event bus methods
  on = EventBus.getInstance().on.bind(EventBus.getInstance());
  once = EventBus.getInstance().once.bind(EventBus.getInstance());
  emit = EventBus.getInstance().emit.bind(EventBus.getInstance());
  emitAsync = EventBus.getInstance().emitAsync.bind(EventBus.getInstance());
  unregister = EventBus.getInstance().unregister.bind(EventBus.getInstance());
  events = EventBus.getInstance().events;
  methods = EventBus.getInstance().methods;

  // Plugin registry methods
  getPlugin: <T extends KeepTrackPlugin>(pluginClass: new (...args: unknown[]) => T) => T | null = <T extends KeepTrackPlugin>(pluginClass: new (...args: unknown[]) => T) =>
    PluginRegistry.getPlugin(pluginClass);
  checkIfLoaded = PluginRegistry.checkIfLoaded.bind(PluginRegistry);
  getPluginByName = PluginRegistry.getPluginByName.bind(PluginRegistry);
  /**
   * The list of all loaded plugins. For debugging/tooling from the console
   * (e.g. enumerating side menus); mirrors the getPluginByName debug helper.
   */
  getPluginList: () => readonly KeepTrackPlugin[] = () => PluginRegistry.plugins;
  unregisterAllPlugins = PluginRegistry.unregisterAllPlugins.bind(PluginRegistry);

  // Service locator methods
  getSoundManager: () => SoundManager = () => ServiceLocator.getSoundManager();
  getRenderer: () => WebGLRenderer = () => ServiceLocator.getRenderer();
  getScene: () => Scene = () => ServiceLocator.getScene();
  getCatalogManager: () => CatalogManager = () => ServiceLocator.getCatalogManager();
  getSensorManager: () => SensorManager = () => ServiceLocator.getSensorManager();
  getUiManager: () => UiManager = () => ServiceLocator.getUiManager();
  getInputManager: () => InputManager = () => ServiceLocator.getInputManager();
  getGroupsManager: () => GroupsManager = () => ServiceLocator.getGroupsManager();
  getTimeManager: () => TimeManager = () => ServiceLocator.getTimeManager();
  getOrbitManager: () => OrbitManager = () => ServiceLocator.getOrbitManager();
  getColorSchemeManager: () => ColorSchemeManager = () => ServiceLocator.getColorSchemeManager();
  getDotsManager: () => DotsManager = () => ServiceLocator.getDotsManager();
  getSensorMath: () => SensorMath = () => Container.getInstance().get<SensorMath>(Singletons.SensorMath);
  getLineManager: () => LineManager = () => ServiceLocator.getLineManager();
  getHoverManager: () => HoverManager = () => ServiceLocator.getHoverManager();
  getMainCamera: () => Camera = () => ServiceLocator.getMainCamera();
  getSatLabelManager: () => SatLabelManager = () => ServiceLocator.getSatLabelManager();
  getMeshManager: () => MeshManager = () => ServiceLocator.getMeshManager();
  /** Multi-View pane layout and per-pane cameras; null before the engine registers it. */
  getViewportManager: () => ViewportManager | null = () => ServiceLocator.getViewportManager();

  // Save utilities
  saveCsv = saveCsv;
  saveXlsx = saveXlsx;
  copyTsvToClipboard = copyTsvToClipboard;
  saveVariable = saveVariable;

  /*
   * USSF Astro Standards SGP4 wasm propagators (optional, license-restricted
   * artifacts served from dist/wasm/sgp4prop/ when present locally). Loaded
   * lazily so the wasm loader stays out of the static import graph.
   */
  loadSgp4Wasm = async (): Promise<Sgp4Wasm> => (await import('./engine/utils/sgp4-wasm-loader')).loadSgp4Wasm();
  loadSgp4XpWasm = async (): Promise<Sgp4XpWasm> => (await import('./engine/utils/sgp4-wasm-loader')).loadSgp4XpWasm();
  /** Whether main-thread Sgp4 propagation is routed through the wasm backend. */
  isWasmPropagatorActive = async (): Promise<boolean> => (await import('./engine/utils/sgp4-wasm-loader')).isWasmPropagatorActive();
}

export const keepTrackApi = new KeepTrackApi();

/**
 * Members of {@link KeepTrackApi} that manage the plugin registry itself (test teardown, console
 * debugging). They are first-party only: `@keeptrack/plugin-api` omits them, and
 * `@keeptrack/plugin-api/internal` exposes the full object.
 */
export type KeepTrackApiAdminMember = 'getPlugin' | 'getPluginByName' | 'getPluginList' | 'unregisterAllPlugins';

/** The public view of {@link KeepTrackApi} that `@keeptrack/plugin-api` exports as `KeepTrackApi`. */
export type PublicKeepTrackApi = Omit<KeepTrackApi, KeepTrackApiAdminMember>;
