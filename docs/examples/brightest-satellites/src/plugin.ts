/**
 * Brightest Satellites: an example community plugin.
 *
 * Adds a bottom-menu button. Clicking it opens a side menu listing the 5 brightest satellites
 * that are in sunlight at the current simulation time. Each row selects that satellite.
 *
 * Imports only `@keeptrack/plugin-api` (root and subpaths) and `ootk`.
 * See docs/plugin-api-migration.md.
 */
import {
  type IBottomIconConfig,
  type ISideMenuConfig,
  KeepTrackPlugin,
  MenuMode,
  getEl,
  getSimTime,
  html,
  keepTrackApi,
  selectSat,
  settingsManager,
  updateDisplaySettings,
} from '@keeptrack/plugin-api';
import { SatMath, SunStatus } from '@keeptrack/plugin-api/analysis';
import { Satellite, Sun } from 'ootk';
import icon from './icon.png';

const LIST_ID = 'brightest-satellites-list';
const MAX_ROWS = 5;

interface BrightRow {
  id: number;
  name: string;
  vmag: number;
}

export class BrightestSatellites extends KeepTrackPlugin {
  readonly id = 'BrightestSatellites';
  dependencies_ = [];

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'brightest-satellites-bottom-icon',
      label: 'Brightest',
      image: icon,
      menuMode: [MenuMode.ANALYSIS, MenuMode.ALL],
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'brightest-satellites-menu',
      title: 'Brightest satellites',
      html: html`
        <div class="row">
          <p>Sunlit satellites with a known magnitude, brightest first.</p>
          <ul id="${LIST_ID}"></ul>
        </div>
      `,
      dragOptions: { isDraggable: true },
    };
  }

  // Bridge to onBottomIconClick until the base class wires up component callbacks.
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  onBottomIconClick(): void {
    this.renderList_(this.findBrightest_());
  }

  private findBrightest_(): BrightRow[] {
    const now = getSimTime();
    const sunEci = Sun.eci(now);
    const rows: BrightRow[] = [];

    // The catalog getter is part of keepTrackApi; no catalog import is needed for a read.
    for (const obj of keepTrackApi.getCatalogManager().objectCache) {
      if (!(obj instanceof Satellite) || obj.vmag === null || obj.vmag === undefined) {
        continue;
      }
      // Smaller magnitude means brighter. Skip anything not fully sunlit.
      if (SatMath.calculateIsInSun(obj, sunEci) !== SunStatus.SUN) {
        continue;
      }
      rows.push({ id: obj.id, name: obj.name, vmag: obj.vmag });
    }

    return rows.sort((a, b) => a.vmag - b.vmag).slice(0, MAX_ROWS);
  }

  private renderList_(rows: BrightRow[]): void {
    const list = getEl(LIST_ID);

    if (!list) {
      return;
    }

    list.textContent = '';

    if (rows.length === 0) {
      list.textContent = 'No sunlit satellite with a known magnitude.';

      return;
    }

    for (const row of rows) {
      const item = document.createElement('li');
      const link = document.createElement('a');

      link.href = '#';
      link.textContent = `${row.name} (mag ${row.vmag.toFixed(1)})`;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        selectSat(row.id);
        // Settings are read-only in plugin API 2.0: read the view, change it through a command.
        if (!settingsManager.isDrawOrbits) {
          updateDisplaySettings({ isDrawOrbits: true });
        }
      });
      item.appendChild(link);
      list.appendChild(item);
    }
  }
}
