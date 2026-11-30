import { SatMath, SunStatus } from '@app/app/analysis/sat-math';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { RfSensor } from '@app/app/sensors/DetailedSensor';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { keepTrackApi } from '@app/keepTrackApi';
import { KeepTrack } from '@app/keeptrack';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SatInfoBoxSensor } from '@app/plugins/sat-info-box-sensor/sat-info-box-sensor';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { StereoMap } from '@app/plugins/stereo-map/stereo-map';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

type StaticHelpers = Record<string, (...args: never[]) => unknown>;

describe('SatInfoBoxSensor TEARR helpers', () => {
  let plugin: SatInfoBoxSensor;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const statics = () => SatInfoBoxSensor as unknown as StaticHelpers;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new SatInfoBoxSensor();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('writeIlluminationStatus_', () => {
    it.each([
      [SunStatus.UMBRAL, 'No Sunlight', 'red'],
      [SunStatus.PENUMBRAL, 'Limited Sunlight', 'orange'],
      [SunStatus.SUN, 'Direct Sunlight', 'green'],
      [SunStatus.UNKNOWN, 'Unable to Calculate', 'red'],
    ])('writes the text and colour for sun status %s', (status, text, color) => {
      const el = document.createElement('div');

      (statics().writeIlluminationStatus_ as (e: HTMLElement, s: SunStatus) => void)(el, status);

      expect(el.innerHTML).toBe(text);
      expect(el.style.color).toBe(color);
    });
  });

  describe('isSelectBoxUpdatable_', () => {
    const call = (obj: unknown) => (statics().isSelectBoxUpdatable_ as (o: unknown) => boolean)(obj);

    // The range row must exist, or the final lookup returns false and hides a removed guard.
    const ensureRangeRow = () => {
      document.getElementById('sat-range')?.remove();
      document.body.insertAdjacentHTML('beforeend', '<div id="sat-range"></div>');
    };

    afterEach(() => {
      document.getElementById('sat-range')?.remove();
    });

    it('is false before KeepTrack is initialized', () => {
      ensureRangeRow();
      const init = vi.spyOn(KeepTrack.getInstance(), 'isInitialized', 'get').mockReturnValue(false);

      expect(call(defaultSat)).toBe(false);

      // Positive control: the same object passes once KeepTrack is initialized.
      init.mockReturnValue(true);
      expect(call(defaultSat)).toBe(true);
    });

    it('is false for an object that is neither a satellite nor a missile', () => {
      ensureRangeRow();
      vi.spyOn(KeepTrack.getInstance(), 'isInitialized', 'get').mockReturnValue(true);

      expect(call({ isSatellite: () => false, isMissile: () => false })).toBe(false);
      expect(call(null)).toBe(false);
      // Positive control: a satellite passes with the same row present.
      expect(call({ isSatellite: () => true, isMissile: () => false })).toBe(true);
    });

    it('follows the presence of the range row for a satellite', () => {
      vi.spyOn(KeepTrack.getInstance(), 'isInitialized', 'get').mockReturnValue(true);
      document.getElementById('sat-range')?.remove();
      expect(call({ isSatellite: () => true, isMissile: () => false })).toBe(false);

      document.body.insertAdjacentHTML('beforeend', '<div id="sat-range"></div>');
      expect(call({ isSatellite: () => true, isMissile: () => false })).toBe(true);
      expect(call({ isSatellite: () => false, isMissile: () => true })).toBe(true);
    });
  });

  describe('hasUnusablePosition_', () => {
    const call = (position: unknown) => (statics().hasUnusablePosition_ as (o: unknown) => boolean)({ position });

    it('accepts a full finite position', () => {
      expect(call({ x: 1, y: 2, z: 3 })).toBe(false);
    });

    it('rejects a missing, zero or NaN coordinate', () => {
      expect(call(undefined)).toBe(true);
      expect(call({ x: 0, y: 2, z: 3 })).toBe(true);
      expect(call({ x: 1, y: 0, z: 3 })).toBe(true);
      expect(call({ x: 1, y: 2, z: 0 })).toBe(true);
      expect(call({ x: 1, y: Number.NaN, z: 3 })).toBe(true);
    });
  });

  describe('rejectIfNotInOrbit_', () => {
    const tm = () => ServiceLocator.getTimeManager();
    const call = (sat: unknown) => (statics().rejectIfNotInOrbit_ as (o: unknown, t: unknown) => boolean)(sat, tm());

    it('does not reject a satellite with a usable position', () => {
      const getEci = vi.spyOn(SatMath, 'getEci');

      expect(call({ position: { x: 1, y: 2, z: 3 } })).toBe(false);
      expect(getEci).not.toHaveBeenCalled();
    });

    it('accepts a satellite whose position can be recomputed', () => {
      vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: { x: 7000, y: 0, z: 0 } } as never);

      expect(call({ position: undefined })).toBe(false);
    });

    it('toasts, clears the selection and rejects when no position exists', () => {
      const toast = vi.fn();
      const selectSat = vi.fn();

      vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: { x: 0, y: 0, z: 0 } } as never);
      vi.spyOn(keepTrackApi, 'getUiManager').mockReturnValue({ toast } as never);
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectSat } as never);

      expect(call({ position: undefined, sccNum: '25544' })).toBe(true);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0]).toContain('25544');
      expect(selectSat).toHaveBeenCalledWith(-1);
    });

    it('rejects when the recomputed position is missing altogether', () => {
      vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: undefined } as never);
      vi.spyOn(keepTrackApi, 'getUiManager').mockReturnValue({ toast: vi.fn() } as never);
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectSat: vi.fn() } as never);

      expect(call({ position: undefined, sccNum: '1' })).toBe(true);
    });
  });

  describe('readOemRae_', () => {
    const call = (oem: unknown) =>
      (statics().readOemRae_ as (o: unknown, t: unknown) => { rae: unknown; isInView: boolean; fovReason?: string })(oem, ServiceLocator.getTimeManager());

    it('returns zeros without a selected sensor', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);

      expect(call({})).toEqual({ rae: { az: 0, el: 0, rng: 0 }, isInView: false, fovReason: undefined });
    });

    it('returns zeros when the ephemeris has no look angle', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
      ServiceLocator.getSensorManager().currentSensors = [defaultSensor];

      expect(call({ rae: () => null })).toEqual({ rae: { az: 0, el: 0, rng: 0 }, isInView: false, fovReason: undefined });
    });

    it('reports the look angle and no reason when in view', () => {
      const sensor = { isRaeInFov: vi.fn().mockReturnValue(true) };
      const rae = { az: 10, el: 20, rng: 300 };

      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
      ServiceLocator.getSensorManager().currentSensors = [sensor as never];

      expect(call({ rae: () => rae })).toEqual({ rae, isInView: true, fovReason: undefined });
      expect(sensor.isRaeInFov).toHaveBeenCalledWith(10, 20, 300);
    });

    it('describes the reason when out of view', () => {
      const sensor = { isRaeInFov: vi.fn().mockReturnValue(false), getFovRejectReason: vi.fn().mockReturnValue(null) };

      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
      ServiceLocator.getSensorManager().currentSensors = [sensor as never];

      const result = call({ rae: () => ({ az: 1, el: 2, rng: 3 }) });

      expect(result.isInView).toBe(false);
      expect(result.fovReason).toBe(SatInfoBoxSensor.describeFovReason_(sensor as never, { az: 1, el: 2, rng: 3 }));
    });
  });

  describe('buildOemTearr_', () => {
    it('uses the ephemeris lla and the simulation time', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
      const oem = Object.create(OemSatellite.prototype) as OemSatellite;

      Object.assign(oem, { name: 'OEM-1' });
      vi.spyOn(oem, 'lla').mockReturnValue({ lat: 1, lon: 2, alt: 3 } as never);
      const tm = ServiceLocator.getTimeManager();
      const tearr = (statics().buildOemTearr_ as (o: unknown, t: unknown) => Record<string, unknown>)(oem, tm);

      expect(tearr).toEqual({
        time: tm.simulationTimeObj.toISOString(),
        az: 0,
        el: 0,
        rng: 0,
        objName: 'OEM-1',
        lat: 1,
        lon: 2,
        alt: 3,
        inView: false,
        fovReason: undefined,
      });
    });
  });

  describe('updateStereoMapIfDue_', () => {
    const call = (realTime: number) => (statics().updateStereoMapIfDue_ as (t: unknown) => void)({ realTime });

    it('updates the map and the timestamp once 30 seconds have passed while the menu is active', () => {
      const updateMap = vi.fn();

      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ isMenuButtonActive: true, updateMap } as never);
      settingsManager.plugins.StereoMap = {} as never;
      settingsManager.lastMapUpdateTime = 1000;

      call(40000);
      expect(updateMap).toHaveBeenCalledTimes(1);
      expect(settingsManager.lastMapUpdateTime).toBe(40000);
    });

    it('does nothing within 30 seconds, with the menu closed, or without the plugin setting', () => {
      const updateMap = vi.fn();
      const getPlugin = vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ isMenuButtonActive: true, updateMap } as never);

      settingsManager.plugins.StereoMap = {} as never;
      settingsManager.lastMapUpdateTime = 1000;
      call(20000);
      expect(settingsManager.lastMapUpdateTime).toBe(1000);

      getPlugin.mockReturnValue({ isMenuButtonActive: false, updateMap } as never);
      call(90000);
      expect(settingsManager.lastMapUpdateTime).toBe(1000);

      settingsManager.plugins.StereoMap = undefined as never;
      getPlugin.mockClear();
      getPlugin.mockReturnValue({ isMenuButtonActive: true, updateMap } as never);
      call(90000);
      expect(updateMap).not.toHaveBeenCalled();
      expect(getPlugin).not.toHaveBeenCalledWith(StereoMap);
    });
  });

  describe('runNextPassSearch_', () => {
    const job = { satId: 5, sensorName: 'Sensor A' };

    it('ignores a job that is no longer the pending one', () => {
      const calc = vi.spyOn(p(), 'calculateNextPassText_');

      p().nextPassPending_ = { satId: 5, sensorName: 'Sensor A' };
      p().runNextPassSearch_(job, defaultSat);

      expect(calc).not.toHaveBeenCalled();
      expect(p().nextPassPending_).not.toBeNull();
    });

    it('drops the job without searching when the selected sensor changed', () => {
      const calc = vi.spyOn(p(), 'calculateNextPassText_');

      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
      p().nextPassPending_ = job;
      p().runNextPassSearch_(job, defaultSat);

      expect(p().nextPassPending_).toBeNull();
      expect(calc).not.toHaveBeenCalled();
    });

    it('caches the parsed result and writes the row for the current selection', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="sat-nextpass"></div>');
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
      ServiceLocator.getSensorManager().currentSensors = [{ objName: 'Sensor A' } as never];
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectedSat: 5 } as never);
      vi.spyOn(p(), 'calculateNextPassText_').mockReturnValue('2021-05-06 07:08:09');
      const write = vi.spyOn(p(), 'writeNextPassRow_').mockImplementation(() => undefined);

      p().nextPassPending_ = job;
      p().runNextPassSearch_(job, defaultSat);

      expect(p().nextPassCache_).toMatchObject({ satId: 5, sensorName: 'Sensor A', resultMs: Date.UTC(2021, 4, 6, 7, 8, 9) });
      expect(p().nextPassText_).toBe('2021-05-06 07:08:09 UTC');
      expect(write).toHaveBeenCalledTimes(1);
    });

    it('keeps a non-time answer as plain text', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
      ServiceLocator.getSensorManager().currentSensors = [{ objName: 'Sensor A' } as never];
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectedSat: 5 } as never);
      vi.spyOn(p(), 'calculateNextPassText_').mockReturnValue('No Passes in 2 Days');

      p().nextPassPending_ = job;
      p().runNextPassSearch_(job, defaultSat);

      expect(p().nextPassCache_.resultMs).toBeNull();
      expect(p().nextPassText_).toBe('No Passes in 2 Days');
    });
  });

  describe('groupReasonLines_', () => {
    const call = (inFov: boolean, html: string, lines: { category: string; text: string }[]) =>
      (statics().groupReasonLines_ as (a: boolean, b: string, c: unknown) => string)(inFov, html, lines);

    it('keeps the current reason and appends kinematic lines out of view', () => {
      const html = call(false, 'Below min el', [
        { category: 'kinematic', text: 'extra' },
        { category: 'sensor', text: 'dark' },
      ]);

      expect(html).toContain('Below min el; extra');
      expect(html).toContain('<br>');
      expect(html).toContain('dark');
    });

    it('shows only the sensor line group when in view and omits the group when empty', () => {
      const inView = call(true, 'ignored', [{ category: 'sensor', text: 'dark' }]);

      expect(inView).not.toContain('ignored');
      expect(inView).toContain('dark');

      const noSensor = call(false, 'r', [{ category: 'kinematic', text: 'k' }]);

      expect(noSensor).not.toContain('<br>');
    });
  });

  describe('out of FOV rows', () => {
    it('writes unknown for zero look angles, clears titles and dashes the optical rows', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="o-az" title="x"></div><div id="o-el" title="x"></div><div id="o-rng" title="x"></div><div id="o-ra"></div><div id="o-dec"></div><div id="o-vmag"></div><div id="o-bw"></div><div id="o-tmx"></div>'
      );
      const els = Object.fromEntries(['az', 'el', 'rng', 'ra', 'dec', 'vmag', 'bw', 'tmx'].map((k) => [k, document.getElementById(`o-${k}`)]));
      const elements = { az: els.az, el: els.el, rng: els.rng, ra: els.ra, dec: els.dec, vmag: els.vmag, beamwidth: els.bw, maxTmx: els.tmx };

      ServiceLocator.getSensorManager().currentTEARR = { az: 0, el: 12.34, rng: 1500.5, fovReason: 'because' } as never;
      ServiceLocator.getSensorManager().currentSensors = [defaultSensor];
      vi.spyOn(SatInfoBoxSensor as unknown as { appendReasonExtras_: () => void }, 'appendReasonExtras_').mockImplementation(() => undefined);

      p().updateSatTearrOutFov_(elements, ServiceLocator.getSensorManager());

      expect(els.az!.innerHTML).toBe('Unknown');
      expect(els.el!.innerHTML).toContain('12.3');
      expect(els.rng!.innerHTML).toContain('km');
      expect(els.az!.title).toBe('');
      expect(els.vmag!.innerHTML).toBe('-');
      expect(els.ra!.innerHTML).toBe('-');
      expect(els.dec!.innerHTML).toBe('-');
      expect(els.bw!.innerHTML).toBe('-');
      expect(els.tmx!.innerHTML).toBe('-');
    });

    it('skips every missing row without throwing and still sets the reason row', () => {
      const none = { az: null, el: null, rng: null, ra: null, dec: null, vmag: null, beamwidth: null, maxTmx: null };
      const setReason = vi.spyOn(SatInfoBoxSensor as unknown as { setReasonRow_: (t: string | null) => void }, 'setReasonRow_').mockImplementation(() => undefined);

      ServiceLocator.getSensorManager().currentTEARR = { az: 1, el: 1, rng: 1 } as never;
      ServiceLocator.getSensorManager().currentSensors = [defaultSensor];
      vi.spyOn(SatInfoBoxSensor as unknown as { appendReasonExtras_: () => void }, 'appendReasonExtras_').mockImplementation(() => undefined);

      p().updateSatTearrOutFov_(none, ServiceLocator.getSensorManager());

      expect(setReason).toHaveBeenCalledWith('Out of FOV');
    });

    it('puts the RF beamwidth in the beamwidth tooltip and unknown for a sensor without one', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="o2-bw"></div>');
      const bw = document.getElementById('o2-bw') as HTMLElement;
      const elements = { az: null, el: null, rng: null, ra: null, dec: null, vmag: null, beamwidth: bw, maxTmx: null };
      const rf = Object.create(RfSensor.prototype) as RfSensor;

      rf.beamwidth = 2 as never;
      ServiceLocator.getSensorManager().currentTEARR = { az: 1, el: 1, rng: 1 } as never;
      vi.spyOn(SatInfoBoxSensor as unknown as { appendReasonExtras_: () => void }, 'appendReasonExtras_').mockImplementation(() => undefined);

      ServiceLocator.getSensorManager().currentSensors = [rf];
      p().updateSatTearrOutFov_(elements, ServiceLocator.getSensorManager());
      expect(bw.title).toBe('2°');

      rf.beamwidth = 0 as never;
      p().updateSatTearrOutFov_(elements, ServiceLocator.getSensorManager());
      expect(bw.title).toBe('Unknown');
    });
  });
});
