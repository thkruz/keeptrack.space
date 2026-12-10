/* eslint-disable dot-notation */

import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath, SunStatus } from '@app/engine/math/sat-math';
import { getEl } from '@app/engine/utils/get-el';
import { CONJUNCTION_DEFAULT_HALF_WIDTH_SEC } from '@app/plugins/reports/conjunction-report-core';
import { ReportsPlugin } from '@app/plugins/reports/reports';
import { REPORT_DEFAULTS } from '@app/plugins/reports/reports-core';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('ReportsPlugin private helpers', () => {
  let plugin: ReportsPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new ReportsPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('readOptionsFromForm_', () => {
    const setSel = (id: string, value: string): void => {
      const el = getEl(id) as HTMLSelectElement;

      if (![...el.options].some((o) => o.value === value)) {
        el.add(new Option(value, value));
      }
      el.value = value;
    };

    it('reads every control into the plugin options', () => {
      setSel('reports-window', '3600');
      setSel('reports-step', '10');
      setSel('reports-conj-window', String(72 * 3600));
      setSel('reports-format', 'csv');
      p().readOptionsFromForm_();

      expect(p().windowSec_).toBe(3600);
      expect(p().stepSec_).toBe(10);
      expect(p().conjHalfWidthSec_).toBe(72 * 3600);
      expect(p().format_).toBe('csv');
    });

    it('falls back to the defaults when a numeric value does not parse', () => {
      setSel('reports-window', 'abc');
      setSel('reports-step', 'abc');
      setSel('reports-conj-window', 'abc');
      p().readOptionsFromForm_();

      expect(p().windowSec_).toBe(REPORT_DEFAULTS.windowSec);
      expect(p().stepSec_).toBe(REPORT_DEFAULTS.stepSec);
      expect(p().conjHalfWidthSec_).toBe(CONJUNCTION_DEFAULT_HALF_WIDTH_SEC);
    });

    it('ignores an unknown format and keeps the previous one', () => {
      p().format_ = 'json';
      setSel('reports-format', 'pdf');
      p().readOptionsFromForm_();

      expect(p().format_).toBe('json');
    });

    it('skips controls that are not in the DOM and still persists', () => {
      const persist = vi.spyOn(p(), 'persistOptions_');

      document.getElementById('reports-window')?.remove();
      document.getElementById('reports-step')?.remove();
      document.getElementById('reports-format')?.remove();
      document.getElementById('reports-conj-window')?.remove();
      p().windowSec_ = 99;
      p().readOptionsFromForm_();

      expect(p().windowSec_).toBe(99);
      expect(persist).toHaveBeenCalledTimes(1);
    });
  });

  describe('findReportPasses_', () => {
    const t0 = new Date('2022-01-01T00:00:00Z').getTime();
    const sensor = { name: 'FAKE', minEl: 0 };
    const options = { startTime: new Date(t0), windowSec: 3600, stepSec: 60 };
    const VISIBLE_UNTIL = t0 + 10 * 60_000;

    const stubSky = (elAt: (ms: number) => number | null) => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec').mockReturnValue(defaultSat.satrec as never);
      vi.spyOn(SatMath, 'getRae').mockImplementation(((date: Date) => ({ az: 1, el: elAt(date.getTime()), rng: 1 })) as never);
      vi.spyOn(SatMath, 'checkIsInView').mockImplementation(((_s: unknown, rae: { el: number }) => rae.el > 0) as never);
    };

    it('clips a pass that is already in view at the window start and re-peaks it inside the window', () => {
      stubSky((ms) => (ms <= VISIBLE_UNTIL ? 40 - (ms - t0) / 60_000 : -5));
      vi.spyOn(p(), 'findPasses_').mockReturnValue([]);

      const passes = p().findReportPasses_(defaultSat, sensor, options);

      expect(passes).toHaveLength(1);
      expect(passes[0].edge).toBe('start');
      expect(passes[0].aos.getTime()).toBe(t0);
      expect(passes[0].los.getTime()).toBeGreaterThanOrEqual(VISIBLE_UNTIL);
      expect(passes[0].los.getTime()).toBeLessThan(VISIBLE_UNTIL + 60_000);
      expect(passes[0].los.getTime() % 1000).toBe(0);
      expect(passes[0].maxEl).toBeCloseTo(40, 0);
      expect(passes[0].maxElTime.getTime()).toBe(t0);
    });

    it('clips a pass that is still in view at the window end', () => {
      stubSky((ms) => (ms >= t0 + 50 * 60_000 ? 10 + (ms - t0 - 50 * 60_000) / 60_000 : -5));
      vi.spyOn(p(), 'findPasses_').mockReturnValue([]);

      const passes = p().findReportPasses_(defaultSat, sensor, options);

      expect(passes).toHaveLength(1);
      expect(passes[0].edge).toBe('end');
      expect(passes[0].los.getTime()).toBe(t0 + 3600 * 1000);
      expect(passes[0].aos.getTime()).toBeGreaterThan(t0 + 49 * 60_000);
      expect(passes[0].aos.getTime() % 1000).toBe(0);
    });

    it('returns no pass when the object is never above the horizon, including unresolved elevations', () => {
      stubSky(() => null);
      vi.spyOn(p(), 'findPasses_').mockReturnValue([]);

      expect(p().findReportPasses_(defaultSat, sensor, options)).toEqual([]);
    });
  });

  describe('sunStatusAt_', () => {
    const date = new Date('2026-06-01T00:00:00Z');
    const sat = { eci: vi.fn() };

    beforeEach(() => {
      sat.eci.mockReturnValue({ position: { x: 7000, y: 0, z: 0 } });
      vi.spyOn(ServiceLocator.getScene().sun, 'getEci').mockReturnValue([1.5e8, 0, 0] as never);
      vi.spyOn(SatMath, 'sunSatEarthAngle').mockReturnValue(33 as never);
    });

    it('returns null when the object has no state vector', () => {
      sat.eci.mockReturnValue(null);

      expect(ReportsPlugin['sunStatusAt_'](sat as never, date)).toBeNull();
    });

    it.each([
      [SunStatus.SUN, 'sun'],
      [SunStatus.PENUMBRAL, 'penumbral'],
      [SunStatus.UMBRAL, 'umbral'],
    ])('maps %s to the %s illumination with the sun angle', (status, expected) => {
      vi.spyOn(SatMath, 'calculateIsInSun').mockReturnValue(status as never);

      expect(ReportsPlugin['sunStatusAt_'](sat as never, date)).toEqual({ illumination: expected, sunAngleDeg: 33 });
    });

    it('reports unknown for a status it does not recognise', () => {
      vi.spyOn(SatMath, 'calculateIsInSun').mockReturnValue(99 as never);

      expect(ReportsPlugin['sunStatusAt_'](sat as never, date)?.illumination).toBe('unknown');
    });
  });

  describe('findSatellite_', () => {
    it('returns the satellite for a known NORAD number', () => {
      const catalog = ServiceLocator.getCatalogManager();
      const sat = new Satellite({
        id: 4,
        name: 'X',
        tle1: '1 39084U 13008A   22221.78099992  .00000176  00000-0  49109-4 0  9999' as never,
        tle2: '2 39084  98.2198 291.4222 0001287  95.0667 265.0678 14.57105218504766' as never,
      });

      vi.spyOn(catalog, 'sccNum2Id').mockReturnValue(4 as never);
      vi.spyOn(catalog, 'getObject').mockReturnValue(sat as never);

      expect(p().findSatellite_('39084')).toBe(sat);
    });

    it.each([[null], [-1]])('returns null when the id is %s', (id) => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id').mockReturnValue(id as never);
      const getObject = vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject');

      expect(p().findSatellite_('1')).toBeNull();
      expect(getObject).not.toHaveBeenCalled();
    });

    it('returns null for an object that is not a Satellite', () => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id').mockReturnValue(4 as never);
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue({ id: 4 } as never);

      expect(p().findSatellite_('1')).toBeNull();
    });

    it('returns null when the catalog throws', () => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id').mockImplementation(() => {
        throw new Error('no catalog');
      });

      expect(p().findSatellite_('1')).toBeNull();
    });

    it('secondaryName_ is empty for an empty id and the satellite name otherwise', () => {
      vi.spyOn(p(), 'findSatellite_').mockReturnValue({ name: 'DEB' });

      expect(p().secondaryName_('')).toBe('');
      expect(p().secondaryName_('5')).toBe('DEB');
    });
  });

  describe('getSelectedSensorQuiet_', () => {
    it('returns the first current sensor when one is selected', () => {
      const sm = ServiceLocator.getSensorManager();

      vi.spyOn(sm, 'isSensorSelected').mockReturnValue(true);
      sm.currentSensors = [{ name: 'A' }, { name: 'B' }] as never;

      expect(p().getSelectedSensorQuiet_()).toEqual({ name: 'A' });
    });

    it('returns null when no sensor is selected or the list is empty', () => {
      const sm = ServiceLocator.getSensorManager();
      const selected = vi.spyOn(sm, 'isSensorSelected').mockReturnValue(false);

      expect(p().getSelectedSensorQuiet_()).toBeNull();
      selected.mockReturnValue(true);
      sm.currentSensors = [];
      expect(p().getSelectedSensorQuiet_()).toBeNull();
    });

    it('returns null instead of throwing when the sensor manager fails', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockImplementation(() => {
        throw new Error('no sensor manager');
      });

      expect(p().getSelectedSensorQuiet_()).toBeNull();
    });
  });

  describe('generateScreeningCompare_', () => {
    const run = (primaryId: string) => ({ primaryId, startTimeMs: 0, endTimeMs: 1, rows: [] });

    it('requires two retained runs', () => {
      vi.spyOn(p(), 'getRetainedScreeningRuns_').mockReturnValue([run('1')]);

      expect(() => p().generateScreeningCompare_({ generatedAt: new Date(0) })).toThrow();
    });

    it('does not exclude lineage rows when the two runs belong to different families', () => {
      vi.spyOn(p(), 'getRetainedScreeningRuns_').mockReturnValue([run('222'), run('111')]);
      vi.spyOn(p(), 'findSatellite_').mockReturnValue(null);
      vi.spyOn(p(), 'buildAnalysisEnv_').mockReturnValue({
        analysisEpoch: new Date(0),
        wallClock: new Date(0),
        appVersion: 't',
        covarianceConfidenceLevel: 1,
        primaryHardBodyRadiusKm: 0.01,
        secondaryHardBodyRadiusKm: 0.01,
      });
      const lineage = vi.spyOn(p(), 'lineageExclusions_');

      const data = p().generateScreeningCompare_({ generatedAt: new Date(0) });

      expect(lineage).not.toHaveBeenCalled();
      expect(data.filename).toBe('screening-compare-111-222');
    });

    it('excludes the family when both runs share a root', () => {
      vi.spyOn(p(), 'getRetainedScreeningRuns_').mockReturnValue([run('111'), run('111')]);
      vi.spyOn(p(), 'findSatellite_').mockReturnValue(null);
      vi.spyOn(p(), 'buildAnalysisEnv_').mockReturnValue({
        analysisEpoch: new Date(0),
        wallClock: new Date(0),
        appVersion: 't',
        covarianceConfidenceLevel: 1,
        primaryHardBodyRadiusKm: 0.01,
        secondaryHardBodyRadiusKm: 0.01,
      });
      const lineage = vi.spyOn(p(), 'lineageExclusions_').mockReturnValue(['9']);

      p().generateScreeningCompare_({ generatedAt: new Date(0) });

      expect(lineage).toHaveBeenCalledWith('111', ['111', '111']);
    });
  });
});
