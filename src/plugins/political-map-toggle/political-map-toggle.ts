import {
  EventBus,
  EventBusEvent,
  type IBottomIconConfig,
  type ICommandPaletteCommand,
  IconPlacement,
  type IKeyboardShortcut,
  KeepTrackPlugin,
  keepTrackApi,
  SoundNames,
  settingsManager,
  ToastMsgType,
  t7e,
  UtilityGroup,
  updateDisplaySettings,
} from '@keeptrack/plugin-api';
import mapImage from '@public/img/icons/map.png';

/** Cycle order for the political overlay: borders first, then both, then labels alone. */
const MODES: { borders: boolean; labels: boolean; toastKey: 'modeOff' | 'modeBorders' | 'modeBordersLabels' | 'modeLabels' }[] = [
  { borders: false, labels: false, toastKey: 'modeOff' },
  { borders: true, labels: false, toastKey: 'modeBorders' },
  { borders: true, labels: true, toastKey: 'modeBordersLabels' },
  { borders: false, labels: true, toastKey: 'modeLabels' },
];

export class PoliticalMapToggle extends KeepTrackPlugin {
  readonly id = 'PoliticalMapToggle';
  dependencies_ = [];

  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'political-map-toggle-bottom-icon',
      label: 'Political Map',
      image: mapImage,
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.LAYER_TOGGLE,
    };
  }

  addJs(): void {
    super.addJs();

    // Sync button state with the settings at launch - the overlay may already be on
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      if (settingsManager.isDrawPoliticalMap || settingsManager.isDrawPoliticalLabels) {
        this.setBottomIconToSelected();
      }
    });

    // Earth presets write the political-map settings directly; keep the icon in step with them.
    EventBus.getInstance().on(EventBusEvent.earthLookApplied, () => this.syncIconState());
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'l',
        shift: false,
        callback: () => this.cycleMode(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'PoliticalMapToggle.cycle',
        label: t7e('plugins.PoliticalMapToggle.commandPalette.cycle'),
        category: 'Display',
        shortcutHint: 'l',
        callback: () => this.cycleMode(),
      },
      {
        id: 'PoliticalMapToggle.toggle',
        label: t7e('plugins.PoliticalMapToggle.commandPalette.toggle'),
        category: 'Display',
        callback: () => this.toggleBorders(),
      },
      {
        id: 'PoliticalMapToggle.toggleLabels',
        label: t7e('plugins.PoliticalMapToggle.commandPalette.toggleLabels'),
        category: 'Display',
        callback: () => this.toggleCountryLabels(),
      },
    ];
  }

  /** Icon clicks walk the same 4-state cycle as the 'L' key. */
  onBottomIconClick(): void {
    this.cycleMode();
  }

  /**
   * Advances the overlay through: off -> borders -> borders + labels -> labels -> off.
   * The bottom icon lights up whenever any part of the overlay is visible.
   */
  cycleMode(): void {
    const current = MODES.findIndex((m) => m.borders === settingsManager.isDrawPoliticalMap && m.labels === settingsManager.isDrawPoliticalLabels);
    const next = MODES[(current + 1) % MODES.length];

    updateDisplaySettings({ isDrawPoliticalMap: next.borders });
    updateDisplaySettings({ isDrawPoliticalLabels: next.labels });

    this.syncIconState();
    keepTrackApi.getSoundManager()?.play(next.borders || next.labels ? SoundNames.TOGGLE_ON : SoundNames.TOGGLE_OFF);
    keepTrackApi.getUiManager()?.toast(t7e(`plugins.PoliticalMapToggle.${next.toastKey}` as Parameters<typeof t7e>[0]), ToastMsgType.normal);
  }

  toggleBorders(): void {
    updateDisplaySettings({ isDrawPoliticalMap: !settingsManager.isDrawPoliticalMap });
    this.syncIconState();
    keepTrackApi.getSoundManager()?.play(settingsManager.isDrawPoliticalMap ? SoundNames.TOGGLE_ON : SoundNames.TOGGLE_OFF);
  }

  /** Country name labels are independent of the border overlay so either can be shown alone. */
  toggleCountryLabels(): void {
    updateDisplaySettings({ isDrawPoliticalLabels: !settingsManager.isDrawPoliticalLabels });
    this.syncIconState();
    keepTrackApi.getSoundManager()?.play(settingsManager.isDrawPoliticalLabels ? SoundNames.TOGGLE_ON : SoundNames.TOGGLE_OFF);
  }

  /**
   * Light the icon while any part of the overlay is visible, dim it otherwise. Also runs when Earth presets write
   * the political-map settings directly (earthLookApplied).
   */
  syncIconState(): void {
    const isAnyVisible = settingsManager.isDrawPoliticalMap || settingsManager.isDrawPoliticalLabels;

    if (isAnyVisible) {
      this.setBottomIconToSelected();
    } else {
      // A layer icon going dark must not close whatever side menu is open.
      this.setBottomIconToUnselected(false);
    }
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    PoliticalMapToggle: PoliticalMapToggle;
  }
}
