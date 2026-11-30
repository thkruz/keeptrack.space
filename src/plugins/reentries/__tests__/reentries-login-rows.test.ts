/* eslint-disable @typescript-eslint/no-explicit-any */
import { Reentries } from '@app/plugins/reentries/reentries';
import { Satellite, TleLine1, TleLine2 } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927' as TleLine1;
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537' as TleLine2;

const tipMsg = (id: string, over: Record<string, string> = {}) =>
  ({ NORAD_CAT_ID: id, ID: id, DECAY_EPOCH: '2026-11-15 10:00:00', MSG_EPOCH: '2026-11-14 10:00:00', LAT: '10', LON: '20', WINDOW: '60', NEXT_REPORT: '12', ...over }) as any;

describe('Reentries login state and TIP rows', () => {
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment();
    global.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) })) as any;
    plugin = new Reentries();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onUserLogin_ and onUserLogout_', () => {
    it('only records the login while the menu is closed', () => {
      const toolbar = vi.spyOn(plugin, 'updateToolbarForLoginState_').mockImplementation(() => undefined);
      const fetchTip = vi.spyOn(plugin, 'fetchTipData_').mockImplementation(() => undefined);

      plugin.isMenuButtonActive = false;
      plugin.onUserLogin_();
      expect(plugin.isLoggedIn_).toBe(true);
      expect(toolbar).not.toHaveBeenCalled();
      expect(fetchTip).not.toHaveBeenCalled();
    });

    it('refreshes the toolbar and fetches when the menu is open and no TIP data is loaded', () => {
      const toolbar = vi.spyOn(plugin, 'updateToolbarForLoginState_').mockImplementation(() => undefined);
      const fetchTip = vi.spyOn(plugin, 'fetchTipData_').mockImplementation(() => undefined);

      plugin.isMenuButtonActive = true;
      plugin.tipList_ = [];
      plugin.onUserLogin_();
      expect(toolbar).toHaveBeenCalledTimes(1);
      expect(fetchTip).toHaveBeenCalledTimes(1);
    });

    it('does not refetch when TIP data is already loaded', () => {
      vi.spyOn(plugin, 'updateToolbarForLoginState_').mockImplementation(() => undefined);
      const fetchTip = vi.spyOn(plugin, 'fetchTipData_').mockImplementation(() => undefined);

      plugin.isMenuButtonActive = true;
      plugin.tipList_ = [tipMsg('1')];
      plugin.onUserLogin_();
      expect(fetchTip).not.toHaveBeenCalled();
    });

    it('logout clears the flag and only touches the toolbar while the menu is open', () => {
      const toolbar = vi.spyOn(plugin, 'updateToolbarForLoginState_').mockImplementation(() => undefined);

      plugin.isLoggedIn_ = true;
      plugin.isMenuButtonActive = false;
      plugin.onUserLogout_();
      expect(plugin.isLoggedIn_).toBe(false);
      expect(toolbar).not.toHaveBeenCalled();
      plugin.isMenuButtonActive = true;
      plugin.onUserLogout_();
      expect(toolbar).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateToolbarForLoginState_', () => {
    const fetchBtn = () => document.getElementById('reentries-fetch-btn') as HTMLElement;
    const refreshBtn = () => document.getElementById('reentries-refresh-btn') as HTMLElement;

    beforeEach(() => {
      expect(fetchBtn()).not.toBeNull();
      expect(refreshBtn()).not.toBeNull();
    });

    it('logged in: hides Fetch and shows Refresh', () => {
      plugin.isLoggedIn_ = true;
      plugin.updateToolbarForLoginState_();
      expect(fetchBtn().style.display).toBe('none');
      expect(refreshBtn().style.display).toBe('flex');
    });

    it('logged out with no data: shows Fetch and hides Refresh', () => {
      plugin.isLoggedIn_ = false;
      plugin.tipList_ = [];
      plugin.updateToolbarForLoginState_();
      expect(fetchBtn().style.display).toBe('flex');
      expect(refreshBtn().style.display).toBe('none');
    });

    it('logged out with data: hides Fetch and shows Refresh', () => {
      plugin.isLoggedIn_ = false;
      plugin.tipList_ = [tipMsg('1')];
      plugin.updateToolbarForLoginState_();
      expect(fetchBtn().style.display).toBe('none');
      expect(refreshBtn().style.display).toBe('flex');
    });

    it('tolerates missing buttons in either state', () => {
      fetchBtn().remove();
      refreshBtn().remove();
      plugin.isLoggedIn_ = true;
      plugin.updateToolbarForLoginState_();
      plugin.isLoggedIn_ = false;
      plugin.updateToolbarForLoginState_();
      expect(document.getElementById('reentries-fetch-btn')).toBeNull();
    });
  });

  describe('createTipRow_ for a catalog object', () => {
    const buildRow = (sat: Satellite) => {
      vi.spyOn(Reentries as any, 'tipSat_').mockReturnValue(sat);
      plugin.tipList_ = [tipMsg('25544')];
      const table = document.getElementById('reentries-tip-table') as HTMLTableElement;

      return plugin.createTipRow_(table, 0) as HTMLTableRowElement;
    };
    const texts = (row: HTMLTableRowElement) => Array.from(row.cells).map((c) => c.textContent);

    it('shows the catalog RCS, the age of the elset and the dry mass', () => {
      const sat = new Satellite({ id: 0, tle1: TLE1, tle2: TLE2 });

      sat.rcs = 3.5 as never;
      sat.dryMass = '420000' as never;
      const row = buildRow(sat);
      const cells = texts(row);

      expect(row.dataset.reentered).toBeUndefined();
      expect(row.cells).toHaveLength(11);
      expect(cells[0]).toBe('25544');
      expect(cells[7]).toBe('3.5');
      expect(cells[9]).toBe('420000');
      expect(Number.isFinite(Number(cells[8]))).toBe(true);
    });

    it('falls back to the historical estimate or unknown when the catalog has no RCS', () => {
      const sat = new Satellite({ id: 0, tle1: TLE1, tle2: TLE2 });

      sat.rcs = null as never;
      const cells = texts(buildRow(sat));

      // 2-dp estimate when one exists, otherwise the localized unknown label
      expect(cells[7]).toMatch(/^(\d+\.\d{2}|Unknown)$/u);
      // No dry mass or dimensions on this object
      expect(cells[9]).toBe('Unknown');
      expect(cells[10]).toBe('Unknown');
    });

    it('shows an unknown flight path angle when the elements cannot be propagated', () => {
      const sat = new Satellite({ id: 0, tle1: TLE1, tle2: TLE2 });

      vi.spyOn(sat, 'toClassicalElements').mockImplementation(() => {
        throw new Error('decayed');
      });
      expect(texts(buildRow(sat))[6]).toBe('Unknown');
    });

    it('formats a computed flight path angle in degrees', () => {
      const sat = new Satellite({ id: 0, tle1: TLE1, tle2: TLE2 });

      vi.spyOn(sat, 'toClassicalElements').mockReturnValue({ trueAnomaly: 1 } as never);
      expect(texts(buildRow(sat))[6]).toMatch(/^\d+\.\d{2}°$/u);
    });
  });
});
