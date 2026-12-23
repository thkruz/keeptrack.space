import { GroupType } from '@app/app/data/object-group';
import { SensorMath } from '@app/app/sensors/sensor-math';
import { CameraType } from '@app/engine/camera/camera-type';
import { GetSatType, SolarBody } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { userActionGate } from '@app/engine/core/user-action-gate';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { settingsManager } from '@app/settings/settings';
import { controllerCommands } from './controller-tools';

export type LibraryScreen = 'groups' | 'appearance' | 'schemes' | 'presets' | 'themes' | 'observer' | 'sites' | 'passes' | 'explore';
export interface Choice {
  label: string;
  run: () => void;
  satId?: number;
}

interface Navigation {
  open: (screen: LibraryScreen | 'globe' | 'finder') => void;
  back: () => void;
  members: (name: string, ids: number[]) => void;
  refresh: () => void;
}

// The app layer cannot import plugin classes, so name only the members used here.
type GroupsPlugin = KeepTrackPlugin & { getMemberIds(groupName: string): readonly number[] };
type PresetsPlugin = KeepTrackPlugin & { getAppliedPresetId(): string | null; captureLook(): () => void };

export class ControllerLibrary {
  private restoreLook_?: () => void;
  private restoreGroup_?: () => void;
  private previousFrame_ = CameraType.FIXED_TO_SAT_ECI;
  private originalScheme_ = '';
  private originalTheme_ = '';

  get isolated() {
    return Boolean(this.restoreGroup_);
  }

  // A temporary one-object group must not overwrite the desktop search or persist Hide Others.
  isolate(id: number): void {
    this.restoreIsolation();
    const groups = ServiceLocator.getGroupsManager();
    const colors = ServiceLocator.getColorSchemeManager();
    const previous = groups.selectedGroup;
    const scheme = colors.currentColorScheme;
    const useGroup = colors.isUseGroupColorScheme;
    const alpha = settingsManager.colors.transparent;
    const overlay = settingsManager.isGroupOverlayDisabled;
    const single = groups.createGroup(GroupType.ID_LIST, [id]);

    single.isOverlayHidden = true;
    settingsManager.colors.transparent = [0, 0, 0, 0];
    groups.selectGroup(single);
    colors.calculateColorBuffers(true);
    colors.reloadColors();
    this.restoreGroup_ = () => {
      settingsManager.colors.transparent = alpha;
      if (groups.selectedGroup === single) {
        groups.clearSelect();
        if (previous) {
          groups.selectGroup(previous);
        }
        settingsManager.isGroupOverlayDisabled = overlay;
        colors.isUseGroupColorScheme = useGroup;
        colors.setColorScheme(scheme, true);
      }
      colors.calculateColorBuffers(true);
      colors.reloadColors();
    };
  }

  restoreIsolation(): void {
    this.restoreGroup_?.();
    this.restoreGroup_ = undefined;
  }

  rememberFrame(): void {
    const type = ServiceLocator.getMainCamera().cameraType;

    this.previousFrame_ = type === CameraType.FIXED_TO_SAT_LVLH ? type : CameraType.FIXED_TO_SAT_ECI;
  }

  returnFromFirstPerson(): boolean {
    const camera = ServiceLocator.getMainCamera();

    if (camera.cameraType !== CameraType.SATELLITE_FIRST_PERSON) {
      return false;
    }
    camera.cameraType = this.previousFrame_;
    camera.state.ftsRotateReset = true;

    return true;
  }

  returnToEarth(): boolean {
    if (settingsManager.centerBody === SolarBody.Earth || !settingsManager.centerBody) {
      return false;
    }
    const earth = controllerCommands('PlanetsMenuPlugin', 'center.Earth')[0];

    if (!earth || !userActionGate.allowSelection(-1)) {
      return false;
    }
    earth.callback();

    return true;
  }

  build(mode: LibraryScreen, selected: number, nav: Navigation): { title: string; rows: Choice[] } {
    const rows: Choice[] = [];
    const add = (label: string, run: () => void) => rows.push({ label, run });
    const page = (label: string, screen: LibraryScreen) => add(label, () => nav.open(screen));
    let title = '';
    let presets: PresetsPlugin | null = null;

    switch (mode) {
      case 'groups': {
        title = 'Satellite groups';
        const groups = PluginRegistry.getPluginById('SatConstellations') as GroupsPlugin | null;

        for (const command of controllerCommands('SatConstellations', '')) {
          add(command.label, () => {
            const catalog = ServiceLocator.getCatalogManager();
            const ids = groups?.getMemberIds(command.id.slice('SatConstellations.'.length)) ?? [];

            nav.members(
              command.label,
              ids.filter((id) => catalog.getSat(id, GetSatType.EXTRA_ONLY)?.active)
            );
          });
        }
        break;
      }
      case 'appearance':
        title = 'Colors & appearance';
        page('Satellite colors', 'schemes');
        page('Earth presets', 'presets');
        page('Interface theme', 'themes');
        break;
      case 'schemes': {
        title = 'Satellite colors';
        const manager = ServiceLocator.getColorSchemeManager();
        const current = manager.currentColorScheme.id;
        const commands = controllerCommands('ColorMenu', 'setColorScheme.');

        for (const command of commands) {
          const id = command.id.slice('ColorMenu.setColorScheme.'.length);
          const label = manager.colorSchemeInstances[id]?.label ?? command.label;

          add((id === current ? '✓  ' : '') + label, () => {
            this.restoreIsolation();
            this.originalScheme_ ||= manager.currentColorScheme.id;
            command.callback();
            nav.refresh();
          });
        }
        const restore = commands.find((entry) => entry.id === `ColorMenu.setColorScheme.${this.originalScheme_}`);

        if (restore) {
          add('Restore original colors', () => {
            restore.callback();
            this.originalScheme_ = '';
            nav.refresh();
          });
        }
        break;
      }
      case 'presets':
        title = 'Earth presets';
        presets = PluginRegistry.getPluginById('EarthPresetsPlugin') as PresetsPlugin | null;
        for (const command of controllerCommands('EarthPresetsPlugin', 'preset.')) {
          const active = command.id === `EarthPresetsPlugin.preset.${presets?.getAppliedPresetId()}`;

          add((active ? '✓  ' : '') + command.label, () => {
            this.restoreLook_ ??= presets?.captureLook();
            command.callback();
            nav.refresh();
          });
        }
        if (this.restoreLook_) {
          add('Restore original Earth', () => {
            this.restoreLook_?.();
            this.restoreLook_ = undefined;
            nav.refresh();
          });
        }
        break;
      case 'themes': {
        title = 'Interface theme';
        const commands = controllerCommands('ThemeSwitcher', '');

        for (const command of commands) {
          const active = command.id === `ThemeSwitcher.${settingsManager.theme}`;

          add((active ? '✓  ' : '') + command.label, () => {
            this.originalTheme_ ||= settingsManager.theme;
            if (!command.isAvailable || command.isAvailable()) {
              command.callback();
            }
            nav.refresh();
          });
        }
        const original = commands.find((command) => command.id === `ThemeSwitcher.${this.originalTheme_}`);

        if (original) {
          add('Restore original theme', () => {
            original.callback();
            this.originalTheme_ = '';
            nav.refresh();
          });
        }
        break;
      }
      case 'observer': {
        const sensors = ServiceLocator.getSensorManager();
        const observer = sensors.currentSensors[0];

        title = observer ? `Observer · ${observer.uiName}` : 'Observer & passes';
        page('Choose observer', 'sites');
        if (selected < 0) {
          add('Find a satellite', () => nav.open('finder'));
        } else if (observer) {
          page('Next passes · 48 hours', 'passes');
        }
        const reset = controllerCommands('SensorListPlugin', 'resetSensor')[0];

        if (observer && reset) {
          add('Clear observer', () => {
            reset.callback();
            nav.refresh();
          });
        }
        break;
      }
      case 'sites': {
        title = 'Choose observer';
        const commands = [...controllerCommands('SensorListPlugin', 'setSavedSite.'), ...controllerCommands('SensorListPlugin', 'setSensor.')];

        for (const command of commands) {
          if (!command.isAvailable || command.isAvailable()) {
            add(command.label, () => {
              command.callback();
              nav.back();
            });
          }
        }
        break;
      }
      case 'passes': {
        const sat = ServiceLocator.getCatalogManager().getSat(selected);
        const observer = ServiceLocator.getSensorManager().currentSensors[0];

        title = 'Passes · UTC';
        if (sat?.satrec && observer) {
          title = `${sat.name} · ${observer.uiName} · UTC`;
          const passes = SensorMath.nextNpasses(sat, [observer], 2, 30, 5);

          for (const pass of passes) {
            add(pass.toISOString().slice(0, 19).replace('T', ' '), () => {
              const clock = ServiceLocator.getTimeManager();
              const timeMs = pass.getTime();

              if (clock.isTimeChangingEnabled && userActionGate.allowTime({ timeMs })) {
                clock.changeSimulationTime(timeMs);
                nav.open('globe');
              }
            });
          }
        }
        if (!rows.length) {
          add('No passes found · Back', nav.back);
        }
        break;
      }
      case 'explore':
        title = 'Explore';
        if (!settingsManager.isDisablePlanets) {
          for (const command of controllerCommands('PlanetsMenuPlugin', 'center.')) {
            add(command.label, () => {
              if (userActionGate.allowSelection(-1)) {
                this.restoreIsolation();
                command.callback();
                nav.open('globe');
              }
            });
          }
        }
        break;
      default:
        break;
    }
    if (!rows.length) {
      add('Unavailable · Back', nav.back);
    }

    return { title, rows };
  }
}
