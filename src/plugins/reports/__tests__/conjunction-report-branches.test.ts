import type { ConjunctionAnalysisState, ManeuverOption, MeanElements } from '@app/engine/conjunction/analysis-state';
import { conjunctionReportFromState, maneuverReportFromState, screeningCompareReportFromState } from '@app/plugins/reports/conjunction-report-core';

const baseState = (over: Partial<ConjunctionAnalysisState> = {}): ConjunctionAnalysisState => ({
  schemaVersion: 2,
  kind: 'conjunction',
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

const section = (data: { sections: { title: string; table?: { rows: string[][] } }[] }, index: number) => data.sections[index];

const mean = (over: Partial<MeanElements> = {}): MeanElements => ({
  epochIso: '2026-11-12T00:00:00.000Z',
  inclinationDeg: 98.2,
  raanDeg: 291.4,
  eccentricity: 0.0001,
  argPerigeeDeg: 95,
  meanAnomalyDeg: 265,
  meanMotionRevPerDay: 14.57,
  periodMin: 98.8,
  apogeeKm: 700,
  perigeeKm: 698,
  semiMajorAxisKm: 7077,
  bstar: 0.00004,
  ...over,
});

const option = (over: Partial<ManeuverOption> = {}): ManeuverOption => ({
  id: 'A',
  label: 'Option A',
  parentNoradId: '39084',
  analystNoradId: '90001',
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

describe('conjunctionReportFromState with a sparse state', () => {
  it('falls back to generic filename parts and keeps only the objects section when there is no encounter', () => {
    const data = conjunctionReportFromState(baseState({ notes: ['first note', 'second note'] }));

    expect(data.filename).toBe('conjunction-primary-secondary');
    expect(data.sections).toHaveLength(1);
    expect(data.header).toContain('first note\nsecond note\n\n');
    expect(data.table?.rows).toEqual([]);
  });

  it('adds a sensor pass section only when a sensor and its pass windows exist', () => {
    const none = conjunctionReportFromState(baseState({ missionImpact: { sensorName: 'Eglin', passWindows: null, notes: [] } }));
    const withPasses = conjunctionReportFromState(
      baseState({
        missionImpact: {
          sensorName: 'Eglin',
          passWindows: [{ noradId: '39084', aosIso: '2026-11-12T01:00:00.000Z', losIso: '2026-11-12T01:10:00.000Z', maxElevationDeg: 42.26 }],
          notes: [],
        },
      })
    );

    expect(none.sections).toHaveLength(1);
    expect(withPasses.sections).toHaveLength(2);
    expect(section(withPasses, 1).title).toContain('Eglin');
    expect(section(withPasses, 1).table?.rows[0]).toContain('42.3');
    expect(section(withPasses, 1).table?.rows[0][0]).toBe('39084');
  });

  it('maps a geometry sample to formatted time, signed RIC and relative speed', () => {
    const data = conjunctionReportFromState(
      baseState({
        relativeGeometry: [{ timeIso: '2026-11-12T00:00:10.000Z', offsetSec: 10, rangeKm: 12.3456, ricKm: { radial: 1, intrack: -2, crosstrack: 0 }, relativeSpeedKmS: 0.01234 }],
      })
    );
    const row = data.table!.rows[0];

    expect(row[1]).toBe('10');
    expect(row[3]).toMatch(/^\+1/u);
    expect(row[4]).toMatch(/^-2/u);
    expect(row[6]).toBe('0.0123');
  });
});

describe('maneuverReportFromState mean element table', () => {
  const meanSection = (state: ConjunctionAnalysisState) => {
    const data = maneuverReportFromState(state);

    return data.sections.find((s) => s.table?.rows.some((r) => r[0] === 'Epoch' || (r.length === 4 && r[3] === '-')));
  };

  it('shows N/A for both sides and every change when no elements are recoverable', () => {
    const sec = meanSection(baseState({ kind: 'maneuver', maneuverOptions: [option()] }));

    expect(sec).toBeDefined();
    const rows = sec!.table!.rows;

    expect(rows[0][3]).toBe('-');
    expect(rows.slice(1).every((r) => r[1] === 'N/A' && r[2] === 'N/A' && r[3] === 'N/A')).toBe(true);
  });

  it('formats pre, post and signed deltas to the per-element precision', () => {
    const sec = meanSection(
      baseState({
        kind: 'maneuver',
        maneuverOptions: [option({ preMeanElements: mean(), postMeanElements: mean({ inclinationDeg: 98.3 }), meanElementDeltas: { inclinationDeg: 0.1 } })],
      })
    );
    const rows = sec!.table!.rows;
    const inc = rows.find((r) => r[1] === '98.2000' || r[1].startsWith('98.2'))!;

    expect(inc[2]).toContain('98.3');
    expect(inc[3]).toMatch(/^\+0\.1/u);
    // Elements without a delta stay N/A even when both sides exist.
    expect(rows.some((r) => r[1] !== 'N/A' && r[3] === 'N/A')).toBe(true);
  });
});

describe('screeningCompareReportFromState', () => {
  it('uses placeholder filename parts and no sections for an empty state', () => {
    const data = screeningCompareReportFromState(baseState({ kind: 'screening-compare', notes: ['n1'] }));

    expect(data.filename).toBe('screening-compare-pre-post');
    expect(data.sections).toEqual([]);
    expect(data.header).toContain('n1\n\n');
    expect(data.table?.rows).toEqual([]);
  });

  it('lists the objects section when objects are present', () => {
    const data = screeningCompareReportFromState(
      baseState({
        kind: 'screening-compare',
        objects: [
          {
            role: 'primary',
            name: 'LANDSAT 8',
            noradId: '39084',
          } as never,
        ],
      })
    );

    expect(data.sections).toHaveLength(1);
    expect(JSON.stringify(data.sections[0].table)).toContain('LANDSAT 8');
  });
});
