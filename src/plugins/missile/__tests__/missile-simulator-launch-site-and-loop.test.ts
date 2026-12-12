import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { getAttackerSite } from '@app/plugins/missile/missile-arsenal';
import { missileManager } from '@app/plugins/missile/missile-manager';
import { MissileSimulatorPlugin } from '@app/plugins/missile/missile-simulator-plugin';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const setVal = (id: string, value: string) => {
  (getEl(id) as HTMLInputElement).value = value;
};

describe('MissileSimulatorPlugin resolveLaunchSite_ and updateLoop_', () => {
  let plugin: MissileSimulatorPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const toastSpy = () => {
    const spy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    spy.mockClear();

    return spy;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new MissileSimulatorPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    missileManager.missileArray = [] as never;
  });

  describe('resolveLaunchSite_', () => {
    const silo = () => getAttackerSite(201)!;
    const sub = () => getAttackerSite(100)!;

    it('uses the fixed coordinates of a silo and ignores the lat/lon inputs', () => {
      const toast = toastSpy();

      setVal('ms-lat-lau', 'abc');
      const site = p().resolveLaunchSite_(silo());

      expect(site.lat).toBeCloseTo(silo().data[silo().index * 4] as number, 6);
      expect(site.lon).toBeCloseTo(silo().data[silo().index * 4 + 1] as number, 6);
      expect(toast).not.toHaveBeenCalled();
    });

    it('reads the typed coordinates for a submarine', () => {
      setVal('ms-lat-lau', '35.5');
      setVal('ms-lon-lau', '-140.25');

      expect(p().resolveLaunchSite_(sub())).toEqual({ lat: 35.5, lon: -140.25 });
    });

    it('rejects an invalid submarine latitude with a critical toast', () => {
      const toast = toastSpy();

      setVal('ms-lat-lau', '');
      setVal('ms-lon-lau', '10');

      expect(p().resolveLaunchSite_(sub())).toBeNull();
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][1]).toBe(ToastMsgType.critical);
    });

    it('rejects an invalid submarine longitude with a critical toast', () => {
      const toast = toastSpy();

      setVal('ms-lat-lau', '10');
      setVal('ms-lon-lau', 'east');

      expect(p().resolveLaunchSite_(sub())).toBeNull();
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][1]).toBe(ToastMsgType.critical);
    });
  });

  describe('updateLoop_ RV search refresh', () => {
    const missiles = (visible: boolean[]) => visible.map((v, i) => ({ id: i + 1, isVisibleNow: () => v }));

    beforeEach(() => {
      vi.spyOn(ServiceLocator.getOrbitManager(), 'updateOrbitBuffer').mockImplementation(() => undefined);
    });

    it('resets the visible count when there are no missiles', () => {
      p().lastVisibleRvCount_ = 4;
      missileManager.missileArray = [] as never;
      p().updateLoop_();

      expect(p().lastVisibleRvCount_).toBe(-1);
    });

    it('re-runs the RV_ search when the visible count changes and RV_ is the active search', () => {
      const searchManager = ServiceLocator.getUiManager().searchManager;
      const doSearch = vi.spyOn(searchManager, 'doSearch').mockImplementation(() => undefined);

      vi.spyOn(searchManager, 'getCurrentSearch').mockReturnValue('rv_');
      missileManager.missileArray = missiles([true, true, false]) as never;
      p().updateLoop_();

      expect(p().lastVisibleRvCount_).toBe(2);
      expect(doSearch).toHaveBeenCalledWith('RV_');
    });

    it('leaves another active search alone but still records the count', () => {
      const searchManager = ServiceLocator.getUiManager().searchManager;
      const doSearch = vi.spyOn(searchManager, 'doSearch').mockImplementation(() => undefined);

      vi.spyOn(searchManager, 'getCurrentSearch').mockReturnValue('ISS');
      missileManager.missileArray = missiles([true]) as never;
      p().updateLoop_();

      expect(p().lastVisibleRvCount_).toBe(1);
      expect(doSearch).not.toHaveBeenCalled();
    });

    it('does not search again while the visible count is unchanged', () => {
      const searchManager = ServiceLocator.getUiManager().searchManager;
      const doSearch = vi.spyOn(searchManager, 'doSearch').mockImplementation(() => undefined);

      vi.spyOn(searchManager, 'getCurrentSearch').mockReturnValue('RV_');
      missileManager.missileArray = missiles([true, false]) as never;
      p().updateLoop_();
      p().updateLoop_();

      expect(doSearch).toHaveBeenCalledTimes(1);
    });
  });
});
