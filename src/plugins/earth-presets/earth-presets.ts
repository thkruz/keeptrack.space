import {
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  html,
  type ICommandPaletteCommand,
  type IContextMenuConfig,
  KeepTrackPlugin,
  type RmbMenuContext,
  settingsManager,
  t7e,
  updateDisplaySettings,
  updateGraphicsSettings,
} from '@keeptrack/plugin-api';
import { setEarthTextureStyle } from '@keeptrack/plugin-api/internal';
import { AtmosphereSettings, EarthTextureStyle } from '@keeptrack/plugin-api/rendering';
import { PersistenceManager, registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';

export type EarthPresetId = 'satellite' | 'nadir' | 'engineer' | 'opscenter' | '90sGraphics';

/** The settings a preset writes; also what decides whether the preset is still in effect. */
interface EarthPresetLook {
  texture: EarthTextureStyle;
  isDrawCloudsMap: boolean;
  isDrawBumpMap: boolean;
  isDrawSpecMap: boolean;
  isEarthGrayScale: boolean;
  isDrawPoliticalMap: boolean;
  isDrawAtmosphere: AtmosphereSettings;
  isEarthAmbientLighting: boolean;
  /** Night drawn as day (NightToggle on). */
  isNight: boolean;
}

interface EarthPresetDef {
  id: EarthPresetId;
  /** Key under plugins.EarthPresetsPlugin.rmbMenu.* */
  labelKey: string;
  look: EarthPresetLook;
  apply: () => void;
}

function applyLook_(look: EarthPresetLook): void {
  // A texture that fails to start loading must not abort the rest of the switch (flags, night, saved id).
  try {
    setEarthTextureStyle(look.texture);
  } catch (e) {
    errorManagerInstance.log('EarthPresets: texture change failed, applying the rest of the look', e);
    updateGraphicsSettings({ earthTextureStyle: look.texture });
  }
  // The Night toggle (when loaded) hears earthLookApplied and brings its icon and the saved setting in step.
  updateDisplaySettings({
    isDrawCloudsMap: look.isDrawCloudsMap,
    isDrawBumpMap: look.isDrawBumpMap,
    isDrawSpecMap: look.isDrawSpecMap,
    isEarthGrayScale: look.isEarthGrayScale,
    isDrawPoliticalMap: look.isDrawPoliticalMap,
    isDrawAtmosphere: look.isDrawAtmosphere,
    isEarthAmbientLighting: look.isEarthAmbientLighting,
    isDrawNightAsDay: look.isNight,
  });
}

const LOOK_FLAGS_ = ['isDrawCloudsMap', 'isDrawBumpMap', 'isDrawSpecMap', 'isEarthGrayScale', 'isDrawPoliticalMap', 'isDrawAtmosphere', 'isEarthAmbientLighting'] as const;

function isLookActive_(look: EarthPresetLook): boolean {
  return (
    settingsManager.earthTextureStyle === look.texture &&
    Boolean(settingsManager.isDrawNightAsDay) === look.isNight &&
    LOOK_FLAGS_.every((flag) => (settingsManager as unknown as Record<string, unknown>)[flag] === look[flag])
  );
}

function definePreset_(id: EarthPresetId, labelKey: string, look: EarthPresetLook): EarthPresetDef {
  return { id, labelKey, look, apply: () => applyLook_(look) };
}

export class EarthPresetsPlugin extends KeepTrackPlugin {
  readonly id = 'EarthPresetsPlugin';
  dependencies_ = [];

  private static t_(key: string): string {
    return t7e(`plugins.EarthPresetsPlugin.${key}` as Parameters<typeof t7e>[0]);
  }

  private static appliedPresetId_: EarthPresetId | null = null;

  /** Snapshot the whole Earth look, custom settings included. The returned function puts it back. */
  captureLook(): () => void {
    const id = EarthPresetsPlugin.lastAppliedPresetId;
    const look: EarthPresetLook = {
      texture: settingsManager.earthTextureStyle,
      isNight: settingsManager.isDrawNightAsDay,
      isDrawCloudsMap: settingsManager.isDrawCloudsMap,
      isDrawBumpMap: settingsManager.isDrawBumpMap,
      isDrawSpecMap: settingsManager.isDrawSpecMap,
      isDrawAtmosphere: settingsManager.isDrawAtmosphere,
      isDrawPoliticalMap: settingsManager.isDrawPoliticalMap,
      isEarthGrayScale: settingsManager.isEarthGrayScale,
      isEarthAmbientLighting: settingsManager.isEarthAmbientLighting,
    };

    return () => {
      applyLook_(look);
      EarthPresetsPlugin.appliedPresetId_ = id;
      if (id) {
        PersistenceManager.getInstance().saveItem(StorageKey.EARTH_PRESET, id);
      } else {
        PersistenceManager.getInstance().removeItem(StorageKey.EARTH_PRESET);
      }
      EventBus.getInstance().emit(EventBusEvent.earthLookApplied);
    };
  }

  /**
   * The preset in effect, or null for "Custom". A preset stops being in effect
   * as soon as any of the settings it wrote is changed by hand.
   */
  static get lastAppliedPresetId(): EarthPresetId | null {
    const preset = EarthPresetsPlugin.findPreset_(EarthPresetsPlugin.appliedPresetId_);

    return preset && isLookActive_(preset.look) ? preset.id : null;
  }

  static set lastAppliedPresetId(id: EarthPresetId | null) {
    EarthPresetsPlugin.appliedPresetId_ = id;
  }

  /**
   * Single source of truth for the earth style presets. The right-click menu,
   * the command palette, and the graphics menu dropdown all derive from this.
   */
  static readonly PRESETS: EarthPresetDef[] = [
    definePreset_('satellite', 'satelliteImages', {
      texture: EarthTextureStyle.BLUE_MARBLE,
      isDrawCloudsMap: true,
      isDrawBumpMap: true,
      isDrawSpecMap: true,
      isEarthGrayScale: false,
      isDrawPoliticalMap: true,
      isDrawAtmosphere: AtmosphereSettings.ON,
      isEarthAmbientLighting: true,
      isNight: false,
    }),
    definePreset_('nadir', 'alternateSatelliteImages', {
      texture: EarthTextureStyle.NADIR,
      isDrawCloudsMap: false,
      isDrawBumpMap: false,
      isDrawSpecMap: false,
      isEarthGrayScale: false,
      isDrawPoliticalMap: true,
      isDrawAtmosphere: AtmosphereSettings.ON,
      isEarthAmbientLighting: true,
      isNight: false,
    }),
    definePreset_('engineer', 'engineeringTool', {
      texture: EarthTextureStyle.BLUE_MARBLE,
      isDrawCloudsMap: false,
      isDrawBumpMap: false,
      isDrawSpecMap: false,
      isEarthGrayScale: false,
      isDrawPoliticalMap: false,
      isDrawAtmosphere: AtmosphereSettings.OFF,
      isEarthAmbientLighting: false,
      isNight: true,
    }),
    definePreset_('opscenter', 'operationsCenter', {
      texture: EarthTextureStyle.FLAT,
      isDrawCloudsMap: false,
      isDrawBumpMap: false,
      isDrawSpecMap: false,
      isEarthGrayScale: true,
      isDrawPoliticalMap: true,
      isDrawAtmosphere: AtmosphereSettings.OFF,
      isEarthAmbientLighting: false,
      isNight: true,
    }),
    definePreset_('90sGraphics', 'nineties', {
      texture: EarthTextureStyle.FLAT,
      isDrawCloudsMap: false,
      isDrawBumpMap: false,
      isDrawSpecMap: false,
      isEarthGrayScale: false,
      isDrawPoliticalMap: false,
      isDrawAtmosphere: AtmosphereSettings.OFF,
      isEarthAmbientLighting: false,
      isNight: true,
    }),
  ];

  private static findPreset_(id: string | null): EarthPresetDef | null {
    return id ? (EarthPresetsPlugin.PRESETS.find((p) => p.id === id) ?? null) : null;
  }

  /** Translated display label for a preset. */
  /** Every earth style preset as id and localized label (the Pro graphics menu reads this through `getPlugin`). */
  listPresets(): { readonly id: EarthPresetId; readonly label: string }[] {
    return EarthPresetsPlugin.PRESETS.map((preset) => ({ id: preset.id, label: EarthPresetsPlugin.presetLabel(preset) }));
  }

  /** The preset in effect, or null for "Custom". */
  getAppliedPresetId(): EarthPresetId | null {
    return EarthPresetsPlugin.lastAppliedPresetId;
  }

  /** Apply a preset by id. Returns false for an unknown id and applies nothing. */
  applyPreset(presetId: EarthPresetId): boolean {
    if (!EarthPresetsPlugin.PRESETS.some((preset) => preset.id === presetId)) {
      return false;
    }
    EarthPresetsPlugin.applyPreset(presetId);

    return true;
  }

  static presetLabel(preset: EarthPresetDef): string {
    return EarthPresetsPlugin.t_(`rmbMenu.${preset.labelKey}`);
  }

  /** True once the app finished starting; earlier, the onKeepTrackReady handler restores the saved preset. */
  private static isAppReady_ = false;

  /** Applies a preset by id. Shared by the RMB menu, palette, and graphics menu. */
  static applyPreset(presetId: EarthPresetId): void {
    const preset = EarthPresetsPlugin.findPreset_(presetId);

    if (!preset) {
      return;
    }
    preset.apply();
    // Presets write isDrawNightAsDay and isDrawPoliticalMap directly; the two toggle plugins keep their icons in step.
    EventBus.getInstance().emit(EventBusEvent.earthLookApplied);
    EarthPresetsPlugin.appliedPresetId_ = preset.id;
    // Persist the id so a reload re-applies the whole look, not just the texture.
    PersistenceManager.getInstance().saveItem(StorageKey.EARTH_PRESET, preset.id);
  }

  /**
   * Re-apply the saved preset at boot. Only the texture survives a reload on its
   * own (LAST_MAP), so without this a preset comes back half-applied. Gated like
   * the LAST_MAP restore.
   */
  static restoreSavedPreset(): void {
    if (!settingsManager.isLoadLastMap || settingsManager.isDrawLess || settingsManager.disableUI) {
      return;
    }

    const preset = EarthPresetsPlugin.findPreset_(PersistenceManager.getInstance().getItem(StorageKey.EARTH_PRESET));

    if (preset) {
      EarthPresetsPlugin.applyPreset(preset.id);
    }
  }

  /** The look flags as they were before any preset applied (the texture and the atmosphere and night flags have their own saved settings). */
  private static defaultLookFlags_: Partial<Record<Exclude<(typeof LOOK_FLAGS_)[number], 'isDrawAtmosphere'>, boolean>> | null = null;

  private static readLookFlags_(): Partial<Record<Exclude<(typeof LOOK_FLAGS_)[number], 'isDrawAtmosphere'>, boolean>> {
    const flags: ReturnType<typeof EarthPresetsPlugin.readLookFlags_> = {};

    for (const flag of LOOK_FLAGS_) {
      if (flag !== 'isDrawAtmosphere') {
        flags[flag] = (settingsManager as unknown as Record<string, boolean>)[flag];
      }
    }

    return flags;
  }

  /** No preset saved: put back the flags a preset may have changed and forget the applied preset. */
  private static restoreDefaultLook_(): void {
    EarthPresetsPlugin.appliedPresetId_ = null;
    if (EarthPresetsPlugin.defaultLookFlags_) {
      updateDisplaySettings({ ...EarthPresetsPlugin.defaultLookFlags_ });
    }
    EventBus.getInstance().emit(EventBusEvent.earthLookApplied);
  }

  /** Forget the saved preset once a hand-made change means it is no longer in effect ("Custom"). */
  static forgetPresetIfChanged(): void {
    if (EarthPresetsPlugin.appliedPresetId_ && !EarthPresetsPlugin.lastAppliedPresetId) {
      EarthPresetsPlugin.appliedPresetId_ = null;
      PersistenceManager.getInstance().removeItem(StorageKey.EARTH_PRESET);
    }
  }

  addJs(): void {
    super.addJs();
    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
      EarthPresetsPlugin.isAppReady_ = true;
      EarthPresetsPlugin.restoreSavedPreset();
    });
    // The look flags a preset writes and no other saved setting restores: what they hold before any preset applies is their default
    EarthPresetsPlugin.defaultLookFlags_ = EarthPresetsPlugin.readLookFlags_();
    // A profile switch or account sync replaced the saved preset: apply the whole look now (before start-up, the ready handler does it)
    registerAccountKeyApplier(StorageKey.EARTH_PRESET, (raw) => {
      if (!EarthPresetsPlugin.isAppReady_) {
        return;
      }
      if (EarthPresetsPlugin.findPreset_(raw)) {
        EarthPresetsPlugin.restoreSavedPreset();
      } else {
        EarthPresetsPlugin.restoreDefaultLook_();
      }
    });
    // Settings writes and page exit are the moments a hand-made change must clear the saved id.
    EventBus.getInstance().on(EventBusEvent.saveSettings, () => EarthPresetsPlugin.forgetPresetIfChanged());
    this.scope_.listen(window, 'pagehide', () => EarthPresetsPlugin.forgetPresetIfChanged());
  }

  getContextMenuConfig(): IContextMenuConfig {
    const items = EarthPresetsPlugin.PRESETS.map((preset) => html`<li id="earth-${preset.id}-rmb"><a href="#">${EarthPresetsPlugin.presetLabel(preset)}</a></li>`).join('');

    return {
      level1ElementName: 'earth-rmb',
      group: 'more',
      level1Html: html`<li class="rmb-menu-item" id="earth-rmb"><a href="#">${EarthPresetsPlugin.t_('rmbMenu.title')} &#x27A4;</a></li>`,
      level2ElementName: 'earth-rmb-menu',
      level2Html: html`<ul class='dropdown-contents'>${items}</ul>`,
      order: 15,
      isVisible: (ctx: RmbMenuContext) => ctx.surface === 'earth',
    };
  }

  onContextMenuAction(targetId: string): void {
    const preset = EarthPresetsPlugin.PRESETS.find((p) => `earth-${p.id}-rmb` === targetId);

    if (preset) {
      EarthPresetsPlugin.applyPreset(preset.id);
      this.scope_.reportAction();
    }
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const category = EarthPresetsPlugin.t_('rmbMenu.title');

    return EarthPresetsPlugin.PRESETS.map((preset) => ({
      id: `EarthPresetsPlugin.preset.${preset.id}`,
      label: EarthPresetsPlugin.presetLabel(preset),
      category,
      callback: () => {
        EarthPresetsPlugin.applyPreset(preset.id);
        this.scope_.reportAction();
      },
    }));
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    EarthPresetsPlugin: EarthPresetsPlugin;
  }
}
