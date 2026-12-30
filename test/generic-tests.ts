import { vi } from 'vitest';
import { BottomMenu } from '@app/app/ui/bottom-menu';
import { Constructor } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Engine } from '@app/engine/engine';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { IconPlacement } from '@app/engine/plugins/core/plugin-capabilities';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { resetAppSettings } from '@test/environment/plugin-api-command-mocks';
import { defaultSat, defaultSensor } from './environment/apiMocks';

/**
 * Gets the clickable icon element for a plugin, whether it's in the bottom menu or utility panel.
 */
const getPluginIconEl = (plugin: KeepTrackPlugin): HTMLElement | null => {
  if (plugin.iconPlacement === IconPlacement.UTILITY_ONLY) {
    return getEl(`${plugin.id}-utility-icon`, true);
  }

  return getEl(plugin.bottomIconElementName, true);
};

export const standardPluginSuite = (Plugin: Constructor<KeepTrackPlugin>, pluginName?: string) => {
  pluginName ??= Plugin.name;

  // Tests that init method can be called without errors
  test(`${pluginName}_init`, () => {
    BottomMenu.createBottomMenu();
    standardPluginInit(Plugin);
  });

  test(`${pluginName}_process_init_twice`, () => {
    const plugin = new Plugin();

    expect(plugin.init).toBeDefined();
    expect(() => plugin.init()).not.toThrow();
    expect(() => plugin.init()).toThrow();
  });

  // Tests that html can be added to the DOM
  test(`${pluginName}_add_html`, () => {
    const plugin = new Plugin();

    expect(() => plugin.addHtml()).not.toThrow();
  });

  // Tests that addHtml throws an error if html is already added
  test(`${pluginName}_add_html_twice`, () => {
    const plugin = new Plugin();

    plugin.addHtml();
    expect(() => plugin.addHtml()).toThrow();
  });

  // Tests that js can be added to the DOM
  test(`${pluginName}_add_js`, () => {
    const plugin = new Plugin();

    expect(() => plugin.addJs()).not.toThrow();
  });

  // Tests that addJs throws an error if js is already added
  test(`${pluginName}_add_js_twice`, () => {
    const plugin = new Plugin();

    plugin.addJs();
    expect(() => plugin.addJs()).toThrow();
  });
};

/**
 * Resilient bootstrap smoke suite for plugins that don't fit the full standardPluginSuite
 * (e.g. legacy plugins without a sideMenuTitle, where direct addHtml() title-bar rendering
 * throws under the strict test-env html formatter). Exercises construct + init + the
 * uiManager lifecycle events, plus the init-twice guard — enough to take a plugin file off
 * 0% and cover its constructor, capability config, and event wiring without per-plugin tuning.
 */
export const standardPluginSmokeSuite = (Plugin: Constructor<KeepTrackPlugin>, pluginName?: string) => {
  pluginName ??= Plugin.name;

  test(`${pluginName}_smoke_init`, () => {
    BottomMenu.createBottomMenu();
    const plugin = new Plugin();

    expect(plugin.init).toBeDefined();
    expect(() => plugin.init()).not.toThrow();
    expect(() => EventBus.getInstance().emit(EventBusEvent.uiManagerInit)).not.toThrow();
    expect(() => EventBus.getInstance().emit(EventBusEvent.uiManagerFinal)).not.toThrow();
  });
};

/**
 * Initializes a standard plugin and tests its initialization.
 * @param pluginName - The name of the plugin being tested.
 * @param Plugin - The constructor function of the plugin being tested.
 */
export const standardPluginInit = (Plugin: Constructor<KeepTrackPlugin>) => {
  const plugin = new Plugin();

  expect(plugin.init).toBeDefined();
  expect(() => plugin.init()).not.toThrow();
  expect(() => EventBus.getInstance().emit(EventBusEvent.uiManagerInit)).not.toThrow();
  expect(() => EventBus.getInstance().emit(EventBusEvent.uiManagerFinal)).not.toThrow();

  if (plugin.bottomIconImg && !plugin.bottomIconElementName?.startsWith('plugins.')) {
    if (plugin.iconPlacement === IconPlacement.UTILITY_ONLY) {
      expect(getEl(`${plugin.id}-utility-icon`)).toBeDefined();
      expect(getEl(KeepTrackPlugin.utilityPanelContainerId)!.innerHTML).toContain(`${plugin.id}-utility-icon`);
    } else {
      expect(getEl(plugin.bottomIconElementName)).toBeDefined();
      expect(getEl(KeepTrackPlugin.bottomIconsContainerId)!.innerHTML).toContain(plugin.bottomIconElementName);
    }
  }
};

/** Exercise the plugin lifecycle using the services already supplied by the test fixture. */
export const initPluginUi = (plugin: KeepTrackPlugin) => {
  BottomMenu.createBottomMenu();
  plugin.init();
  EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
  EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
  EventBus.getInstance().emit(EventBusEvent.uiManagerOnReady);
};

export const websiteInit = (plugin: KeepTrackPlugin) => {
  const settingsManager = resetAppSettings();
  const engine = new Engine(KeepTrack.getInstance());

  engine.init();
  engine.renderer.glInit();
  engine.scene.init({
    graphics: engine.renderer.graphics!,
  });
  engine.camera.init();
  engine.timeManager.init();
  ServiceLocator.getColorSchemeManager().init(engine.renderer);
  window.settingsManager = settingsManager;
  (global as unknown as Global).settingsManager = settingsManager;
  initPluginUi(plugin);
  ServiceLocator.getCatalogManager().satCruncherThread = {
    postMessage: vi.fn(),
    sendSatEdit: vi.fn(),
    sendSensorUpdate: vi.fn(),
    sendSunlightViewToggle: vi.fn(),
    sendSatelliteSelected: vi.fn(),
    sendMarkerUpdate: vi.fn(),
    sendCatalogData: vi.fn(),
    sendTimeSync: vi.fn(),
    sendNewMissile: vi.fn(),
    worker: {
      addEventListener: vi.fn(),
      postMessage: vi.fn(),
    },
  } as any;
  // Set up sccIndex so sccNum2Id can find satellites by their catalog number
  ServiceLocator.getCatalogManager().objectCache = [defaultSat];
  ServiceLocator.getCatalogManager().sccIndex = { '00005': 0 };
};

export const standardPluginMenuButtonTests = (Plugin: Constructor<KeepTrackPlugin>, pluginName?: string) => {
  pluginName ??= Plugin.name;

  test(`${pluginName}_turned_off_by_default`, () => {
    const plugin = new Plugin();

    plugin.init();
    expect(plugin.isMenuButtonActive).toBe(false);
  });

  // Tests that other bottom icons being clicked are ignored
  test(`${pluginName}_other_bottom_icon_clicked`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);

    const toggleButton = getPluginIconEl(plugin);

    expect(toggleButton).toBeDefined();
    expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, 'random-icon');
  });

  // Tests that clicking on the bottom icon toggles
  test(`${pluginName}_toggle`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);

    const toggleButton = getPluginIconEl(plugin);

    expect(toggleButton).toBeDefined();
    expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);

    if (plugin.isIconDisabled || plugin.isRequireSatelliteSelected || plugin.isRequireSensorSelected) {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    } else {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeTruthy();
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    }
  });

  // Tests that clicking on the bottom icon toggles with sensor
  test(`${pluginName}_toggle_w_sensor`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);
    ServiceLocator.getSensorManager().setSensor(defaultSensor, 0);

    const toggleButton = getPluginIconEl(plugin);

    expect(toggleButton).toBeDefined();

    if (plugin.isIconDisabled || plugin.isRequireSatelliteSelected) {
      if (plugin.id !== 'Screenshot') {
        expect(toggleButton!.classList.contains(KeepTrackPlugin.iconDisabledClassString)).toBeTruthy();
      }
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    } else {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconDisabledClassString)).toBeFalsy();
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeTruthy();
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    }

    ServiceLocator.getSensorManager().setSensor(null);
  });

  // Tests that clicking on the bottom icon toggles with satellite
  test(`${pluginName}_toggle_w_satellite`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);
    ServiceLocator.getCatalogManager().objectCache = [defaultSat];
    PluginRegistry.getPlugin(SelectSatManager)?.selectSat(0);

    const toggleButton = getPluginIconEl(plugin);

    expect(toggleButton).toBeDefined();
    expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);

    if (plugin.isIconDisabled || plugin.isRequireSensorSelected) {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    } else {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeTruthy();
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    }

    ServiceLocator.getCatalogManager().objectCache = [];
    PluginRegistry.getPlugin(SelectSatManager)?.selectSat(-1);
  });

  // Tests that clicking on the bottom icon toggles with satellite and sensor
  test(`${pluginName}_toggle_w_sat_and_sensor`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);
    ServiceLocator.getSensorManager().setSensor(defaultSensor, 0);
    ServiceLocator.getCatalogManager().objectCache = [defaultSat];
    PluginRegistry.getPlugin(SelectSatManager)?.selectSat(0);

    const toggleButton = getPluginIconEl(plugin);

    expect(toggleButton).toBeDefined();
    expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);

    if (plugin.isIconDisabled) {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    } else {
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeTruthy();
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, plugin.bottomIconElementName);
      expect(toggleButton!.classList.contains(KeepTrackPlugin.iconSelectedClassString)).toBeFalsy();
    }
  });

  // Tests that bottom icon is added to the UI on initialization
  test(`${pluginName}_bottom_icon_added`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);

    if (plugin.bottomIconElementName !== null) {
      if (plugin.iconPlacement === IconPlacement.UTILITY_ONLY) {
        const utilityPanel = getEl(KeepTrackPlugin.utilityPanelContainerId);

        expect(utilityPanel).toBeDefined();
        expect(utilityPanel!.innerHTML).toContain(`${plugin.id}-utility-icon`);
      } else {
        const bottomIcons = getEl(KeepTrackPlugin.bottomIconsContainerId);

        expect(bottomIcons).toBeDefined();
        expect(bottomIcons!.innerHTML).toContain(plugin.bottomIconElementName);
      }
    } else {
      expect(plugin.bottomIconLabel).toBeNull();
    }
  });
};

export const standardPluginRmbTests = (Plugin: Constructor<KeepTrackPlugin>, pluginName?: string) => {
  pluginName ??= Plugin.name;

  // Tests that other bottom icons being clicked are ignored
  describe(`${pluginName}_rmb_clicked`, () => {
    const plugin = new Plugin();

    websiteInit(plugin);

    // Create a list from li ids in rmbL2Html
    const rmbOptions = (plugin.rmbL2Html ?? '')
      .split('<li id="')
      .slice(1)
      .map((s) => s.split('"')[0]);

    // Single-action items have no submenu; the level 1 element is the action itself
    if (rmbOptions.length === 0 && plugin.rmbL1ElementName) {
      rmbOptions.push(plugin.rmbL1ElementName);
    }

    rmbOptions.forEach((rmbOption) => {
      test(`${pluginName}_rmb_clicked_${rmbOption}`, () => {
        const plugin = new Plugin();

        websiteInit(plugin);
        expect(() => EventBus.getInstance().emit(EventBusEvent.rmbMenuActions, rmbOption, -1)).not.toThrow();
        vi.advanceTimersByTime(1000);
        expect(() => EventBus.getInstance().emit(EventBusEvent.rmbMenuActions, rmbOption, -1)).not.toThrow();
        vi.advanceTimersByTime(1000);
      });
    });
  });
};

export const standardClickTests = (Plugin: Constructor<KeepTrackPlugin>) => {
  const pluginTemp = new Plugin();

  const buttonElements = pluginTemp.sideMenuElementHtml
    .split('<button id="')
    .slice(1)
    .map((s) => s.split('"')[0]);

  buttonElements.forEach((buttonElement) => {
    test(`${Plugin.name}_button_${buttonElement}`, () => {
      const plugin = new Plugin();

      websiteInit(plugin);
      expect(getEl(buttonElement)).toBeDefined();
      expect(() => getEl(buttonElement)!.click()).not.toThrow();
      vi.advanceTimersByTime(1000);
    });
  });
};

export const standardChangeTests = (Plugin: Constructor<KeepTrackPlugin>) => {
  const pluginTemp = new Plugin();

  const inputElements = pluginTemp.sideMenuElementHtml
    .split('<input id="')
    .slice(1)
    .map((s) => s.split('"')[0]);

  inputElements.forEach((inputElement) => {
    test(`${Plugin.name}_input_${inputElement}`, () => {
      const plugin = new Plugin();

      websiteInit(plugin);
      const elementDom = getEl(inputElement);

      (<HTMLInputElement>elementDom).value = '1';
      // Fire a change event
      expect(elementDom).toBeDefined();
      expect(() => elementDom!.dispatchEvent(new Event('change'))).not.toThrow();
      vi.advanceTimersByTime(1000);
    });
  });
};
