import type { ConjunctionAnalysisState, ManeuverOption } from '@app/engine/conjunction/analysis-state';
import { AnalysisEnv, buildScreeningCompareState, findEncounter, maneuverReportFromState } from '@app/plugins/reports/conjunction-report-core';
import { diffScreeningRuns } from '@app/plugins/reports/screening-diff';
import { ConjunctionAssessment, Satellite, TleLine1, TleLine2 } from '@ootk/src/main';
import { vi } from 'vitest';

const L8_TLE1 = '1 39084U 13008A   22221.78099992  .00000176  00000-0  49109-4 0  9999';
const L8_TLE2 = '2 39084  98.2198 291.4222 0001287  95.0667 265.0678 14.57105218504766';

const landsat8 = new Satellite({ name: 'LANDSAT 8', tle1: L8_TLE1 as TleLine1, tle2: L8_TLE2 as TleLine2 });
// Same orbit tilted 0.1 deg so a close approach is guaranteed (checksum digits are not validated by the constructor).
const tilted = new Satellite({
  name: 'TEST DEB',
  tle1: L8_TLE1.replace('39084U 13008A  ', '99901U 13008ZZ ') as TleLine1,
  tle2: L8_TLE2.replace('2 39084  98.2198', '2 99901  98.3198') as TleLine2,
});

const env: AnalysisEnv = {
  analysisEpoch: new Date('2022-08-10T00:00:00Z'),
  wallClock: new Date('2026-10-16T00:00:00Z'),
  appVersion: '13.0.0-test',
  covarianceConfidenceLevel: 1,
  primaryHardBodyRadiusKm: 0.01,
  secondaryHardBodyRadiusKm: 0.005,
};

const baseState = (over: Partial<ConjunctionAnalysisState> = {}): ConjunctionAnalysisState => ({
  schemaVersion: 2,
  kind: 'maneuver',
  generatedAtIso: '2026-11-12T00:00:00.000Z',
  generatedWallClockIso: '2026-11-12T00:00:00.000Z',
  appVersion: '13.0.0-test',
  analysisEpochIso: '2026-11-12T00:00:00.000Z',
  ricConvention: 'Secondary minus primary',
  objects: [],
  encounter: null,
  relativeGeometry: [],
  maneuverOptions: [],
  screeningDiff: null,
  missionImpact: { sensorName: null, passWindows: null, notes: [] },
  notes: [],
  ...over,
});

const diff = diffScreeningRuns(
  { primaryId: '1', startTimeMs: 0, endTimeMs: 1, rows: [{ secondaryId: '5', tcaMs: 1000, missDistance: 1, probabilityOfCollision: 1e-3 }] },
  { primaryId: '2', startTimeMs: 0, endTimeMs: 1, rows: [] }
);

const optionWith = (over: Partial<ManeuverOption>): ManeuverOption => ({
  id: 'A',
  label: 'Option A',
  parentNoradId: '1',
  analystNoradId: '2',
  burns: null,
  burnParametersAvailable: false,
  totalDeltaVMs: null,
  preMeanElements: null,
  postMeanElements: null,
  meanElementDeltas: null,
  preEncounter: null,
  postEncounter: null,
  screeningDiff: null,
  screeningDiffUnavailableReason: null,
  ...over,
});

describe('findEncounter fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the scan geometry and a null Pc when the ootk assessment throws', () => {
    vi.spyOn(ConjunctionAssessment.prototype, 'assess').mockImplementation(() => {
      throw new Error('assessment failed');
    });

    const enc = findEncounter(landsat8, tilted, env, 12 * 3600);

    expect(enc).not.toBeNull();
    expect(enc!.pc).toBeNull();
    expect(enc!.ricKm).toEqual({ radial: expect.any(Number), intrack: expect.any(Number), crosstrack: expect.any(Number) });
    expect(enc!.missDistanceKm).toBeGreaterThan(0);
    expect(enc!.missDistanceKm).toBeLessThan(50);
  });

  it('takes the Pc and refined geometry from the assessment when it succeeds', () => {
    const enc = findEncounter(landsat8, tilted, env, 12 * 3600);

    expect(enc).not.toBeNull();
    expect(enc!.ricKm).not.toBeNull();
    expect(enc!.tcaMs).toBeGreaterThan(env.analysisEpoch.getTime() - 12 * 3600 * 1000);
  });
});

describe('maneuverReportFromState sections', () => {
  it('with no maneuver option lists only the objects and the burns-unavailable notice', () => {
    const data = maneuverReportFromState(baseState());

    expect(data.sections).toHaveLength(2);
    expect(data.filename).toBe('maneuver-parent-analyst');
  });

  it('adds the diff summary and the sensor passes', () => {
    const data = maneuverReportFromState(
      baseState({
        maneuverOptions: [optionWith({ screeningDiff: diff })],
        missionImpact: {
          sensorName: 'Eglin',
          passWindows: [{ noradId: '1', aosIso: '2026-11-12T01:00:00.000Z', losIso: '2026-11-12T01:10:00.000Z', maxElevationDeg: 40 }],
          notes: [],
        },
      })
    );

    // objects, burns, mean elements, diff summary, sensor passes
    expect(data.sections).toHaveLength(5);
    expect(data.sections.at(-1)!.table!.rows.flat().join(' ')).toContain('40');
  });

  it('puts the analysis notes under the header when there are any', () => {
    const withNotes = maneuverReportFromState(baseState({ notes: ['careful'] }));
    const without = maneuverReportFromState(baseState());

    expect(withNotes.header).toContain('careful\n\n');
    expect(without.header).not.toContain('careful');
  });
});

describe('buildScreeningCompareState objects', () => {
  const sat = (id: number, name: string, sccNum: string): Satellite =>
    new Satellite({ id, name, tle1: L8_TLE1.replace('39084', sccNum) as TleLine1, tle2: L8_TLE2.replace('39084', sccNum) as TleLine2 });

  it('records no objects when the catalog objects are unknown', () => {
    expect(buildScreeningCompareState({ diff, env }).objects).toEqual([]);
  });

  it('records one object when pre and post are the same satellite', () => {
    const one = sat(1, 'ONE', '39084');

    expect(buildScreeningCompareState({ diff, env, objects: { pre: one, post: one } }).objects).toHaveLength(1);
  });

  it('records a plain primary and an analyst clone, the clone taking the pre object as its uncertainty parent', () => {
    const pre = sat(1, 'ONE', '39084');
    const clone = sat(2, 'CLONE', '90000');

    clone.derivedFromSccNum = '39084';
    const state = buildScreeningCompareState({ diff, env, objects: { pre, post: clone } });

    expect(state.objects.map((o) => o.role)).toEqual(['primary', 'analyst']);
  });

  it('uses the provided uncertainty parents instead of the clone fallback', () => {
    const pre = sat(1, 'ONE', '39084');
    const post = sat(2, 'TWO', '39085');
    const state = buildScreeningCompareState({ diff, env, objects: { pre, post }, uncertaintyParents: { pre: null, post: pre } });

    expect(state.objects).toHaveLength(2);
    expect(state.objects.every((o) => o.role === 'primary')).toBe(true);
  });
});
