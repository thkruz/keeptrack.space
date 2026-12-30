import { type Page, type TestInfo } from '@playwright/test';
import { loadFixedIssScene, selectFixedIss } from './fixed-scene';
import { selectSensor } from './menu-catalog';
import { VIEWPORTS } from './viewports';

/** Fixed sim time of the menu specs (layout check #612, screenshot baselines #613). */
export const MENU_SCENE_DATE = new Date('2008-09-20T12:30:00.000Z');

const CORS = { 'access-control-allow-origin': '*' };

/**
 * The launch, reentry and close approach lists change every day. Fixed answers keep the pictures the same; the far dates keep the events upcoming.
 * The objects are not in the test catalog, so the app asks for no satellite details.
 */
async function pinLiveFeeds(page: Page): Promise<void> {
  await page.route(/^https:\/\/ll(?:dev)?\.thespacedevs\.com\//u, (route) =>
    route.fulfill({
      headers: CORS,
      json: {
        results: ['One', 'Two'].map((name, i) => ({
          name: `Test Launch ${name}`,
          window_start: `2099-01-0${i + 1}T06:00:00Z`,
          window_end: `2099-01-0${i + 1}T07:00:00Z`,
          last_updated: '2026-01-01T00:00:00Z',
          pad: { location: { name: 'Test Site' } },
          launch_service_provider: { name: 'Test Agency', country_code: 'USA' },
          mission: { name: `Test Mission ${name}`, description: 'Test', type: 'Test' },
          rocket: { configuration: { full_name: 'Test Rocket', name: 'Test Rocket', family: 'Test' } },
        })),
      },
    })
  );
  // No generated_at: the menu would turn it into "updated N minutes ago", which changes with the wall clock.
  await page.route('https://api.keeptrack.space/v4/stats/most-tracked', (route) =>
    route.fulfill({
      headers: { ...CORS, 'access-control-allow-headers': '*' },
      json: {
        window_hours: 24,
        top: [
          { rank: 1, norad_cat_id: '25544', count: 90, users: 40 },
          { rank: 2, norad_cat_id: '70001', count: 45, users: 20 },
          { rank: 3, norad_cat_id: '70002', count: 9, users: 5 },
        ],
        trending: [{ rank: 1, norad_cat_id: '70003', count: 12, users: 6 }],
      },
    })
  );
  await page.route('https://r2.keeptrack.space/spacetrack-tip.json', (route) =>
    route.fulfill({
      headers: CORS,
      json: ['70001', '70002'].map((norad, i) => ({
        NORAD_CAT_ID: norad,
        MSG_EPOCH: '2099-01-01 00:00:00',
        INSERT_EPOCH: '2099-01-01 00:00:00',
        DECAY_EPOCH: `2099-01-0${i + 2} 12:00:00`,
        WINDOW: '240',
        REV: '1',
        DIRECTION: 'ascending',
        LAT: '10',
        LON: '20',
        INCL: '51.6',
        NEXT_REPORT: '24',
        ID: `${i + 1}`,
        HIGH_INTEREST: 'N',
        OBJECT_NUMBER: norad,
      })),
    })
  );
  await page.route('https://api.keeptrack.space/v4/close-approaches/compact', (route) =>
    route.fulfill({
      headers: { ...CORS, 'access-control-allow-headers': '*' },
      json: [
        {
          ID: 1,
          SAT1: 70003,
          SAT1_NAME: 'TEST SAT A',
          SAT1_STATUS: '+',
          SAT2: 70004,
          SAT2_NAME: 'TEST SAT B',
          SAT2_STATUS: '+',
          SAT1_AGE_OF_TLE: 0.5,
          SAT2_AGE_OF_TLE: 0.5,
          TOCA: '2099-01-01T06:00:00.000Z',
          MIN_RNG: 0.25,
          DILUTION_THRESHOLD: 0.1,
          REL_SPEED: 12,
          MAX_PROB: 0.0001,
        },
      ],
    })
  );
}

/** The missile simulator opens on a random launch and target pair each session. Aleysk to Washington DC is one of its own presets. */
async function pinMissileScenario(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const [id, value] of [
      ['ms-attacker', '200'],
      ['ms-target', '0'],
    ]) {
      const el = document.getElementById(id) as HTMLSelectElement | null;

      // Phones do not load this menu.
      if (!el) {
        continue;
      }
      el.value = value;
      if (el.value !== value) {
        throw new Error(`#${id} has no option ${value}`);
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
}

/** chromium runs the menu specs at the desktop size; laptop and phone get theirs from the project. Boots the pinned ISS scene, sensor NSN-WALLOPS, ISS selected. */
export async function bootMenuScene(page: Page, testInfo: TestInfo, query?: string): Promise<void> {
  if (testInfo.project.name === 'chromium') {
    await page.setViewportSize({ width: VIEWPORTS.desktop.width, height: VIEWPORTS.desktop.height });
  }
  await pinLiveFeeds(page);
  await loadFixedIssScene(page, { date: MENU_SCENE_DATE, query });
  await pinMissileScenario(page);
  await selectSensor(page);
  await selectFixedIss(page);
}
