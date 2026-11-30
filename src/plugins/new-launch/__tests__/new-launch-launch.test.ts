/* eslint-disable dot-notation */
import { SatMath } from '@app/app/analysis/sat-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { NewLaunch } from '@app/plugins/new-launch/new-launch';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { FormatTle, LaunchWindowFinder, Sgp4 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('NewLaunch launch flow', () => {
  let plugin: NewLaunch;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new NewLaunch();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
    p().isDoingCalculations_ = false;

    // launchFromSite_ reads these from the form / catalog.
    if (!getEl('nl-updown', true)) {
      document.body.insertAdjacentHTML('beforeend', '<input id="nl-updown" value="N" />');
    }
    (getEl('nl-facility') as HTMLInputElement).value = 'DLS';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (ServiceLocator.getCatalogManager() as any).launchSites = { DLS: { lat: 51, lon: 60 } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (ServiceLocator.getColorSchemeManager() as any).calculateColorBuffers = vi.fn();
    vi.spyOn(ServiceLocator.getTimeManager(), 'changeStaticOffset').mockImplementation(() => undefined as never);
    vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined as never);
    // errorManagerInstance.error re-throws in the test env; the code calls it on TLE-gen failure.
    vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('launchFromSite_', () => {
    it('toasts and reverts the time offset when the orbit fit fails', () => {
      vi.spyOn(p(), 'buildLaunchTle_').mockReturnValue(['Error', 'boom']);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      p().launchFromSite_(defaultSat, 5);

      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Failed to Create TLE'), expect.anything());
      expect(p().isDoingCalculations_).toBe(false);
    });

    it('toasts when the generated TLE1 is not 69 characters', () => {
      vi.spyOn(p(), 'buildLaunchTle_').mockReturnValue(['short' as never, 'y'.repeat(69) as never]);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      p().launchFromSite_(defaultSat, 5);

      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Invalid TLE1'), expect.anything());
    });
  });

  describe('createNominalSat_', () => {
    it('returns null when TLE generation fails', () => {
      vi.spyOn(FormatTle, 'createTle').mockReturnValue({ tle1: 'Error', tle2: 'boom' } as never);

      expect(p().createNominalSat_(defaultSat, '00005', 5)).toBeNull();
    });

    it('toasts on an invalid eccentricity format', () => {
      vi.spyOn(FormatTle, 'createTle').mockReturnValue({ tle1: 'Error', tle2: 'boom' } as never);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
      // 9 fractional digits -> fails the /^\d{7}$/ eccentricity-format check.
      const badSat = Object.assign(Object.create(Object.getPrototypeOf(defaultSat)), defaultSat, { eccentricity: 0.123456789 });

      const result = p().createNominalSat_(badSat, '00005', 5);

      expect(toast).toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('createNominalSat_ after TLE generation', () => {
    const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
    const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';
    const input = () => Object.assign(Object.create(Object.getPrototypeOf(defaultSat)), defaultSat, { eccentricity: 0.0012345, epochYear: 24, epochDay: 12.5 });

    beforeEach(() => {
      vi.spyOn(FormatTle, 'createTle').mockReturnValue({ tle1: TLE1, tle2: TLE2 } as never);
    });

    it('returns null when the satrec cannot be built', () => {
      const err = vi.spyOn(Sgp4, 'createSatrec').mockImplementation(() => {
        throw new Error('bad tle');
      });

      expect(p().createNominalSat_(input(), '00005', 5)).toBeNull();
      expect(err).toHaveBeenCalled();
    });

    it('toasts and returns null when the orbit is below the altitude test', () => {
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(0);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toast.mockClear();

      expect(p().createNominalSat_(input(), '00005', 5)).toBeNull();
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Failed'), expect.anything(), true);
    });

    it('returns null when the orbit buffer update throws', () => {
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(500);
      vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData').mockImplementation(() => {
        throw new Error('buffer');
      });

      expect(p().createNominalSat_(input(), '00005', 5)).toBeNull();
    });

    it('creates the satellite, stores it in the catalog and updates the orbit buffer', () => {
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(500);
      const change = vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData').mockImplementation(() => undefined);

      const sat = p().createNominalSat_(input(), '00005', 5);

      expect(sat?.name).toBe('New Launch Nominal');
      expect(sat?.active).toBe(true);
      expect(ServiceLocator.getCatalogManager().objectCache[5]).toBe(sat);
      expect(change).toHaveBeenCalledWith(5, expect.any(String), TLE2);
    });
  });

  describe('executeLaunch_', () => {
    it('creates a nominal sat in the first free slot and launches it', () => {
      const nominal = { active: false, id: 42, sccNum: '90042' };

      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(nominal as never);
      const createSpy = vi.spyOn(p(), 'createNominalSat_').mockReturnValue(defaultSat as never);
      const launchSpy = vi.spyOn(p(), 'launchFromSite_').mockImplementation(() => undefined);

      p().executeLaunch_(defaultSat);

      expect(createSpy).toHaveBeenCalled();
      expect(launchSpy).toHaveBeenCalledWith(defaultSat, 42);
    });

    it('aborts the launch when nominal-sat creation fails', () => {
      const nominal = { active: false, id: 42, sccNum: '90042' };

      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(nominal as never);
      vi.spyOn(p(), 'createNominalSat_').mockReturnValue(null as never);
      const launchSpy = vi.spyOn(p(), 'launchFromSite_').mockImplementation(() => undefined);

      p().executeLaunch_(defaultSat);

      expect(launchSpy).not.toHaveBeenCalled();
      expect(p().isDoingCalculations_).toBe(false);
    });
  });

  describe('extracted launch helpers', () => {
    const restores: (() => void)[] = [];
    const stubProp = (target: Record<string, unknown>, key: string, value: unknown) => {
      const had = key in target;
      const original = target[key];

      target[key] = value;
      restores.push(() => {
        if (had) {
          target[key] = original;
        } else {
          delete target[key];
        }
      });
    };

    afterEach(() => {
      while (restores.length > 0) {
        restores.pop()!();
      }
    });

    const eMsg = (key: string) => `msg:${key}`;
    const L69 = 'x'.repeat(69);

    it('toastTleFailure_ names the failing check', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toast.mockClear();

      p().toastTleFailure_('Error', 'boom', eMsg);
      expect(toast).toHaveBeenLastCalledWith('msg:failedToCreateTle', expect.anything());
      p().toastTleFailure_('short', L69, eMsg);
      expect(toast).toHaveBeenLastCalledWith('msg:invalidTle1Length', expect.anything());
      p().toastTleFailure_(L69, 'short', eMsg);
      expect(toast).toHaveBeenLastCalledWith('msg:invalidTle2Length', expect.anything());
      toast.mockClear();
      p().toastTleFailure_(L69, L69, eMsg);
      expect(toast).not.toHaveBeenCalled();
    });

    it('sendLaunchedSat_ stores the launch params and sends the edit when the orbit is above ground', () => {
      const sendSatEdit = vi.fn();
      const changeOrbitBufferData = vi.fn();
      const seedDotPosition = vi.fn();
      const catalog = ServiceLocator.getCatalogManager() as never as Record<string, unknown>;

      stubProp(catalog, 'satCruncherThread', { sendSatEdit });
      stubProp(catalog, 'seedDotPosition', seedDotPosition);
      vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData').mockImplementation(changeOrbitBufferData);
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(500);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toast.mockClear();
      const tle1 = L69 as never;
      const tle2 = 'y'.repeat(69) as never;

      p().sendLaunchedSat_(defaultSat, 7, { tle1, tle2, launchFac: 'DLS', upOrDown: 'S', simulationTimeObj: new Date() }, eMsg);

      expect(plugin.lastLaunchParams).toMatchObject({ launchSiteKey: 'DLS', launchDirection: 'S', tle1, tle2 });
      expect(sendSatEdit).toHaveBeenCalledWith(7, tle1, tle2, true);
      expect(changeOrbitBufferData).toHaveBeenCalledWith(7, tle1, tle2);
      expect(seedDotPosition).toHaveBeenCalledWith(7);
      expect(toast).not.toHaveBeenCalled();
    });

    it('sendLaunchedSat_ toasts and sends nothing when the altitude test fails', () => {
      const sendSatEdit = vi.fn();

      stubProp(ServiceLocator.getCatalogManager() as never as Record<string, unknown>, 'satCruncherThread', { sendSatEdit });
      vi.spyOn(SatMath, 'altitudeCheck').mockReturnValue(0);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toast.mockClear();
      plugin.lastLaunchParams = null;

      p().sendLaunchedSat_(defaultSat, 7, { tle1: L69 as never, tle2: L69 as never, launchFac: 'DLS', upOrDown: 'N', simulationTimeObj: new Date() }, eMsg);

      expect(toast).toHaveBeenCalledWith('msg:failedAltitudeTest', expect.anything());
      expect(sendSatEdit).not.toHaveBeenCalled();
      expect(plugin.lastLaunchParams).toBeNull();
    });

    it('resolveLaunchTime_ uses 0000z today unless a window was matched', () => {
      p().matchedLaunchTime_ = null;
      const def = p().resolveLaunchTime_() as Date;

      expect(def.getUTCHours()).toBe(0);
      expect(def.getUTCMinutes()).toBe(0);
      const matched = new Date(Date.UTC(2030, 1, 2, 3, 4, 5));

      p().matchedLaunchTime_ = matched;
      expect(p().resolveLaunchTime_()).toBe(matched);
    });

    it('waitForLaunchCruncher_ hands the cruncher worker and a failure handler to waitForCruncher', async () => {
      const wf = await import('@app/engine/utils/waitForCruncher');
      const spy = vi.spyOn(wf, 'waitForCruncher').mockImplementation(() => undefined);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toast.mockClear();

      p().waitForLaunchCruncher_(defaultSat, eMsg);
      const opts = spy.mock.calls[0][0] as { validationFunc: (d: unknown) => boolean; error: () => void; skipNumber: number; maxRetries: number };

      expect(opts.skipNumber).toBe(2);
      expect(opts.maxRetries).toBe(50);
      expect(opts.validationFunc({ satPos: [] })).toBe(true);
      expect(opts.validationFunc({})).toBe(false);
      p().isDoingCalculations_ = false;
      opts.error();
      expect(toast).not.toHaveBeenCalled();
      p().isDoingCalculations_ = true;
      opts.error();
      expect(p().isDoingCalculations_).toBe(false);
      expect(toast).toHaveBeenCalledWith('msg:cruncherFailed', expect.anything());
    });

    it('warnOnBadFormats_ warns once per malformed field', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

      toast.mockClear();
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const good = { eccentricity: 0.0012345, epochYear: 24, epochDay: 12.5 };

      p().warnOnBadFormats_(good, eMsg);
      expect(toast).not.toHaveBeenCalled();

      p().warnOnBadFormats_({ eccentricity: 0.1, epochYear: 123, epochDay: 1234.5 }, eMsg);
      expect(toast.mock.calls.map((c) => c[0])).toEqual(['msg:invalidEpochYearFormat', 'msg:invalidEpochDayFormat']);
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('createPlaneFinder_ follows the drift-aware RAAN when a satrec exists and the epoch RAAN otherwise', () => {
      const site = { lat: 28 as never, lon: -80 as never };
      const drift = vi.spyOn(LaunchWindowFinder, 'meanRaanAt').mockReturnValue(77 as never);
      const withRec = p().createPlaneFinder_({ satrec: { fake: true }, inclination: 51.6, rightAscension: 123, name: 'T', sccNum: '1' }, site);

      expect(withRec.options_.targetRaan).toBeTypeOf('function');
      expect(withRec.options_.targetRaan(new Date())).toBe(77);
      expect(drift).toHaveBeenCalled();
      expect(withRec.options_.direction).toBe('N');
      expect(withRec.options_.inclination).toBe(51.6);

      const noRec = p().createPlaneFinder_({ satrec: null, inclination: 51.6, rightAscension: 123, name: 'T', sccNum: '1' }, site);

      expect(noRec.options_.targetRaan).toBe(123);
    });
  });
});
