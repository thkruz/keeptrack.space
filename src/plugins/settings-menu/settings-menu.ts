import {
  EventBus,
  EventBusEvent,
  getAccountSettingKeys,
  getEl,
  html,
  type ICommandPaletteCommand,
  type IHelpConfig,
  type IKeyboardShortcut,
  type ISettingsContribution,
  initMaterialSelects,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  ModalConfirm,
  reloadPersistedSetting,
  requestSettingsMenuRefresh,
  SoundNames,
  settingsManager,
  t7e,
} from '@keeptrack/plugin-api';
import { registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';
import settingsPng from '@public/img/icons/settings.png';
import { collectSettingsContributions } from '../shared/settings-contributions';
import { attachSettingControlListeners, renderSettingsSection } from '../shared/settings-control-renderer';
import './settings-menu.css';
import { getOwnSettingsSections, resetOwnSettings } from './settings-menu-controls';

/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

/** Shorthand for this plugin's locale keys. */
const l = (key: string): string => t7e(`plugins.SettingsMenuPlugin.${key}` as Parameters<typeof t7e>[0]);

export class SettingsMenuPlugin extends KeepTrackPlugin {
  readonly id = 'SettingsMenuPlugin';
  dependencies_ = [];

  menuMode: MenuMode[] = [MenuMode.SETTINGS, MenuMode.ALL];

  bottomIconElementName: string = 'settings-menu-icon';
  bottomIconImg = settingsPng;
  sideMenuElementName: string = 'settings-menu';

  /** Current text in the filter box, preserved across re-renders. */
  private static filterQuery_ = '';

  sideMenuElementHtml: string = html`
  <div id="settings-menu" class="side-menu-parent start-hidden kt-ui-v13">
    <div id="settings-content" class="side-menu">
      <div class="row">
        <form id="settings-form">
          <div class="settings-filter-wrapper">
            <input id="settings-filter" type="search" autocomplete="off" placeholder="${l('filterPlaceholder')}" />
          </div>
          <div id="settings-own-sections"></div>
          <div id="settings-plugin-sections"></div>
          <div id="settings-no-matches" class="kt-note" style="display: none;">${l('noMatches')}</div>
          <button id="settings-reset" type="button" class="kt-action kt-action--destructive waves-effect">
            <span class="kt-action-label">${l('buttons.resetToDefaults')}</span>
          </button>
        </form>
      </div>
    </div>
  </div>`;

  getHelpConfig(): IHelpConfig {
    return {
      title: l('title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: l('help.overview'),
          image: {
            src: 'img/help/settings-menu/settings-menu.png',
            alt: l('help.imgAlt'),
            caption: l('help.imgCaption'),
          },
        },
        {
          heading: t7e('help.howToUse'),
          content: l('help.howToUse'),
        },
      ],
      tips: [l('help.tip1'), l('help.tip2')],
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    // Ctrl+Comma mirrors the conventional "preferences" shortcut (VS Code,
    // macOS); bound by physical key (Comma) so it works regardless of keyboard
    // layout. Shift+Comma is TimeManager's '<' (jump time back).
    return [
      {
        key: ',',
        code: 'Comma',
        ctrl: true,
        shift: false,
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const category = l('title');

    return [
      {
        id: 'SettingsMenu.open',
        label: l('commands.open'),
        category,
        callback: () => this.bottomMenuClicked(),
      },
      {
        id: 'SettingsMenu.reset',
        label: l('commands.reset'),
        category,
        callback: () => SettingsMenuPlugin.confirmReset(),
      },
    ];
  }

  addHtml(): void {
    super.addHtml();
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      SettingsMenuPlugin.renderAllSections_();

      getEl('settings-reset')?.addEventListener('click', SettingsMenuPlugin.confirmReset);
      getEl('settings-filter')?.addEventListener('input', SettingsMenuPlugin.onFilterInput_);
    });

    EventBus.getInstance().on(EventBusEvent.settingsMenuRefresh, SettingsMenuPlugin.renderAllSections_);

    // A profile switch or account sync changed stored values: apply each one live (null: the default)
    for (const key of getAccountSettingKeys()) {
      registerAccountKeyApplier(key, (raw) => SettingsMenuPlugin.applyRemote_(key, raw));
    }
  }

  /** Pending refreshes of the keys applied in one batch; run once by {@link SettingsMenuPlugin.flushRemote_}. */
  private static needsOrbitRedraw_ = false;
  private static needsOrbitType_ = false;
  private static needsEcfCount_ = false;

  /**
   * Apply one stored value (or its default) onto settingsManager and note the runtime side effects a settings-menu
   * toggle would have triggered. Keys the URL explicitly overrode this session keep their forced value.
   */
  private static applyRemote_(key: StorageKey, raw: string | null): (() => void) | void {
    if (settingsManager.urlOverriddenSettingKeys.has(key) || !reloadPersistedSetting(key, raw)) {
      return;
    }
    if (key === StorageKey.SETTINGS_DRAW_ORBITS) {
      SettingsMenuPlugin.needsOrbitRedraw_ = true;
    } else if (key === StorageKey.SETTINGS_DRAW_TRAILING_ORBITS || key === StorageKey.SETTINGS_DRAW_ECF) {
      SettingsMenuPlugin.needsOrbitType_ = true;
    } else if (key === StorageKey.SETTINGS_ECF_ORBIT_COUNT) {
      SettingsMenuPlugin.needsEcfCount_ = true;
      SettingsMenuPlugin.needsOrbitType_ = true;
    }

    return SettingsMenuPlugin.flushRemote_;
  }

  /** Once per batch: refresh the orbits the applied keys changed, then rebuild the menu. */
  private static readonly flushRemote_ = (): void => {
    const { needsOrbitRedraw_, needsOrbitType_, needsEcfCount_ } = SettingsMenuPlugin;

    SettingsMenuPlugin.needsOrbitRedraw_ = false;
    SettingsMenuPlugin.needsOrbitType_ = false;
    SettingsMenuPlugin.needsEcfCount_ = false;

    if (needsEcfCount_) {
      // The orbit worker keeps its own copy of the count.
      keepTrackApi.getOrbitManager().setEcfOrbitCount(settingsManager.numberOfEcfOrbitsToDraw);
    }
    if (needsOrbitRedraw_) {
      keepTrackApi.getOrbitManager().drawOrbitsSettingChanged();
    }
    if (needsOrbitType_) {
      keepTrackApi.getOrbitManager().updateOrbitType();
    }
    SettingsMenuPlugin.renderAllSections_();
  };

  /** Plugin-contributed sections routed to this menu (`target` absent or `'general'`). */
  private static collectPluginContributions_(): ISettingsContribution[] {
    return collectSettingsContributions('general');
  }

  /**
   * Render a set of contributions into a container and wire their listeners.
   * Replacing the container's innerHTML wholesale lets the old listeners GC with
   * their removed nodes, so this is safe to call repeatedly (refresh / reset).
   */
  private static renderSections_(containerId: string, contributions: ISettingsContribution[]): void {
    // Refresh can fire before the menu is mounted (a plugin emits
    // settingsMenuRefresh during early init), so tolerate a missing container.
    const container = getEl(containerId, true);

    if (!container) {
      return;
    }

    container.innerHTML = contributions.map((c) => renderSettingsSection(c)).join('');

    contributions.forEach((contribution) => {
      contribution.controls.forEach((control) => {
        attachSettingControlListeners(control, contribution.sectionId);
      });
    });
  }

  /**
   * (Re)render the menu's own General/Fast-CPU sections plus every
   * plugin-contributed section, restyle the dropdowns, and re-apply the filter.
   * Rendering reads each control's `get()`, so this also doubles as the
   * load-time sync of every control to its current setting value.
   */
  private static renderAllSections_(): void {
    SettingsMenuPlugin.renderSections_('settings-own-sections', getOwnSettingsSections());
    SettingsMenuPlugin.renderSections_('settings-plugin-sections', SettingsMenuPlugin.collectPluginContributions_());

    initMaterialSelects(getEl('settings-menu', true) ?? document.body);
    SettingsMenuPlugin.applyFilter_(SettingsMenuPlugin.filterQuery_);
  }

  /**
   * Re-sync every rendered control to the current `settingsManager` values.
   * Public entry point for code that mutates settings programmatically (keyboard
   * toggles, scenario / mass-raid loads) and wants an open Settings menu to
   * reflect the change. Rendering reads each control's `get()`, so a re-render
   * IS the sync; it safely no-ops when the menu is not mounted.
   */
  static syncOnLoad(): void {
    SettingsMenuPlugin.renderAllSections_();
  }

  /** Instance entry point for other plugins (`PluginApiMap['SettingsMenuPlugin']`); same as {@link syncOnLoad}. */
  syncSettings(): void {
    SettingsMenuPlugin.syncOnLoad();
  }

  private static onFilterInput_(e: Event): void {
    SettingsMenuPlugin.filterQuery_ = (e.target as HTMLInputElement).value;
    SettingsMenuPlugin.applyFilter_(SettingsMenuPlugin.filterQuery_);
  }

  /**
   * Narrow the visible controls to those whose label text contains the query.
   * Empty sections (every row filtered out) are hidden so the menu collapses to
   * just the matches; when nothing matches, a "No matching settings" note shows
   * instead of a blank menu. Uses substring matching - no regex - so any user
   * input is a safe literal.
   */
  private static applyFilter_(query: string): void {
    const menu = getEl('settings-menu', true);

    if (!menu) {
      return;
    }

    const needle = query.trim().toLowerCase();
    let anySectionVisible = false;

    menu.querySelectorAll<HTMLElement>('.kt-section').forEach((section) => {
      if (SettingsMenuPlugin.filterSection_(section, needle)) {
        anySectionVisible = true;
      }
    });

    const noMatches = menu.querySelector<HTMLElement>('#settings-no-matches');

    if (noMatches) {
      noMatches.style.display = needle.length > 0 && !anySectionVisible ? '' : 'none';
    }
  }

  /** Filters one section's rows and sub-groups; returns whether any row stayed visible. */
  private static filterSection_(section: HTMLElement, needle: string): boolean {
    let anyVisible = false;

    section.querySelectorAll<HTMLElement>('.switch.row, .input-field').forEach((row) => {
      const isMatch = needle.length === 0 || (row.textContent ?? '').toLowerCase().includes(needle);

      row.style.display = isMatch ? '' : 'none';
      if (isMatch) {
        anyVisible = true;
      }
    });

    // A sub-group whose rows are all filtered out hides its heading too.
    section.querySelectorAll<HTMLElement>('.kt-subgroup').forEach((group) => {
      const hasVisibleRow = Array.from(group.querySelectorAll<HTMLElement>('.switch.row, .input-field')).some((row) => row.style.display !== 'none');

      group.style.display = hasVisibleRow ? '' : 'none';
    });

    section.style.display = anyVisible ? '' : 'none';

    return anyVisible;
  }

  /** Ask before wiping every display option; the button and the palette command both come here. */
  static confirmReset(): void {
    ModalConfirm.getInstance().open(() => SettingsMenuPlugin.resetToDefaults(), {
      title: l('buttons.resetToDefaults'),
      message: l('resetConfirm'),
      confirmText: l('buttons.resetToDefaults'),
      cancelText: t7e('modalConfirm.cancel'),
      isDestructive: true,
    });
  }

  static resetToDefaults(): void {
    keepTrackApi.getSoundManager()?.play(SoundNames.BUTTON_CLICK);
    resetOwnSettings();
    // Re-render so every control (own + contributed) reflects the restored values.
    requestSettingsMenuRefresh();
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SettingsMenuPlugin: SettingsMenuPlugin;
  }
}
