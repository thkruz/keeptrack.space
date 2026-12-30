import type { Page } from '@playwright/test';
import { loadFixedIssScene, selectFixedIss } from './fixed-scene';
import { selectSensor } from './menu-catalog';
import { MENU_SCENE_DATE } from './menu-scene';

// Synthetic second orbit at the ISS epoch. 39508 is in the broadcast satellite catalog.
const TV_TLE = [
  'TEST TV',
  '1 39508U 14006A   08264.51782528  .00000000  00000-0  00000-0 0  9994',
  '2 39508   0.0500 247.4627 0006703 130.5360 325.0288  1.00270000 12346',
].join('\n');

/** Run these menus last so the second satellite and watchlist never affect ordinary menus or picture references. */
export async function bootExtendedScene(page: Page): Promise<void> {
  const headers = { 'access-control-allow-origin': '*' };

  await page.route('**/data/covariance.json', (route) => route.fulfill({
    headers,
    json: { v: 1, ts: MENU_SCENE_DATE.getTime(), days: 1, count: 1, fields: [], data: { '25544': [1, 2, 2, 0, 0, 0, 3, 0, 1] } },
  }));
  await page.route('**/v4/channels/**', (route) => route.fulfill({
    headers,
    json: [{ satellite: 'TEST TV', tvchannel: 'News', beam: 'Global', freq: '11000', system: 'DVB-S', SRFEC: '27500', video: 'HD', lang: 'en', encryption: 'Free' }],
  }));
  // Otherwise the desktop map command redirects to a different plugin when it is available.
  await loadFixedIssScene(page, { date: MENU_SCENE_DATE, extraTle: TV_TLE, plugins: { FlatMapView: { enabled: false } } });
  await selectSensor(page);
  await selectFixedIss(page);
}

interface SceneApi {
  getCatalogManager(): { sccNum2Id(s: string): number | null };
  getPluginByName(id: 'SelectSatManager'): { selectSat(id: number): void; setSecondarySat(id: number, silent: boolean): void };
  getPluginByName(id: 'WatchlistPlugin'): { addSat(id: number): void };
}

export async function prepareExtendedMenu(page: Page, plugin: string): Promise<void> {
  await page.evaluate((id) => {
    const api = (window as unknown as { keepTrack: { api: SceneApi } }).keepTrack.api;
    const catalog = api.getCatalogManager();
    const iss = catalog.sccNum2Id('25544');
    const tv = catalog.sccNum2Id('39508');

    if (iss === null || tv === null) {
      throw new Error('Missing ISS or test TV satellite');
    }
    const selection = api.getPluginByName('SelectSatManager');

    if (id === 'OverflightPlugin') {
      api.getPluginByName('WatchlistPlugin').addSat(iss);
    } else if (id === 'RicPlot') {
      selection.setSecondarySat(tv, true);
    } else if (id === 'TransponderChannelData') {
      selection.selectSat(tv);
    }
  }, plugin);
}
