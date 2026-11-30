import { CONJUNCTION_ANALYSIS_SCHEMA_VERSION, RIC_CONVENTION, validateConjunctionAnalysisState } from '@app/engine/conjunction/analysis-state';
import { describe, expect, it } from 'vitest';

type Rec = Record<string, unknown>;

const baseState = (): Rec => ({
  schemaVersion: CONJUNCTION_ANALYSIS_SCHEMA_VERSION,
  kind: 'conjunction',
  generatedAtIso: '2026-10-17T02:08:07.000Z',
  generatedWallClockIso: '2026-10-16T04:27:47.000Z',
  appVersion: '13.0.0',
  analysisEpochIso: '2026-10-17T02:08:07.000Z',
  ricConvention: RIC_CONVENTION,
  objects: [],
  encounter: null,
  relativeGeometry: [],
  maneuverOptions: [],
  screeningDiff: null,
  missionImpact: { sensorName: null, passWindows: null, notes: [] },
  notes: [],
});

const withExternal = (externalMessage: unknown): string[] => validateConjunctionAnalysisState({ ...baseState(), externalMessage });

const withOptions = (maneuverOptions: unknown): string[] => validateConjunctionAnalysisState({ ...baseState(), maneuverOptions });

const validMessage = (): Rec => ({
  source: 'manual',
  originator: null,
  messageId: null,
  creationDateIso: null,
  primaryDesignator: null,
  secondaryDesignator: null,
  pcMethod: null,
  message: {
    tcaIso: '2026-10-17T00:40:00.000Z',
    tcaMs: 1,
    missDistanceKm: 0.4,
    ricKm: null,
    relativeSpeedKmS: null,
    pc: null,
    primarySigmasKm: null,
    secondarySigmasKm: null,
  },
  keepTrack: null,
});

describe('Checker.externalMessage', () => {
  it('accepts absent and null messages', () => {
    expect(withExternal(undefined)).toEqual([]);
    expect(withExternal(null)).toEqual([]);
  });

  it('accepts a message whose keepTrack block is null', () => {
    expect(withExternal(validMessage())).toEqual([]);
  });

  it('rejects a non-object message and stops there', () => {
    expect(withExternal('cdm')).toEqual(['$.externalMessage: expected external message or null']);
    expect(withExternal(['x'])).toEqual(['$.externalMessage: expected external message or null']);
  });

  it('names every bad envelope field', () => {
    const errors = withExternal({ ...validMessage(), originator: 4, creationDateIso: 'yesterday', pcMethod: {} });

    expect(errors).toContain('$.externalMessage.originator: expected string or null');
    expect(errors).toContain('$.externalMessage.creationDateIso: expected ISO date string or null');
    expect(errors).toContain('$.externalMessage.pcMethod: expected string or null');
  });

  it('requires the inner message to be an object', () => {
    expect(withExternal({ ...validMessage(), message: 'x' })).toContain('$.externalMessage.message: expected object');
  });

  it('validates the inner message numbers and vectors', () => {
    const msg = validMessage();

    msg.message = { ...(msg.message as Rec), tcaIso: 'x', tcaMs: 'y', pc: 'z', ricKm: { radial: 1 } };
    const errors = withExternal(msg);

    expect(errors).toContain('$.externalMessage.message.tcaIso: expected ISO date string');
    expect(errors).toContain('$.externalMessage.message.tcaMs: expected number');
    expect(errors).toContain('$.externalMessage.message.pc: expected number or null');
    expect(errors.some((e) => e.startsWith('$.externalMessage.message.ricKm'))).toBe(true);
  });

  it('validates a keepTrack block when present', () => {
    const good = { ...validMessage(), keepTrack: { rangeKm: 1, ricKm: { radial: 1, intrack: 2, crosstrack: 3 }, relativeSpeedKmS: 4, pc: null, riskLevel: 'low' } };

    expect(withExternal(good)).toEqual([]);

    const bad = { ...validMessage(), keepTrack: { rangeKm: 'far', ricKm: null, relativeSpeedKmS: 4, pc: null, riskLevel: 'scary' } };
    const errors = withExternal(bad);

    expect(errors).toContain('$.externalMessage.keepTrack.rangeKm: expected number');
    expect(errors.some((e) => e.startsWith('$.externalMessage.keepTrack.riskLevel: expected one of'))).toBe(true);
  });

  it('rejects a keepTrack block that is not an object or null', () => {
    expect(withExternal({ ...validMessage(), keepTrack: 'x' })).toContain('$.externalMessage.keepTrack: expected object or null');
  });
});

describe('Checker.maneuverOption', () => {
  const option = (extra: Rec = {}): Rec => ({
    id: 'opt-1',
    label: 'Radial burn',
    parentNoradId: null,
    analystNoradId: null,
    burnParametersAvailable: true,
    burns: null,
    totalDeltaVMs: null,
    preMeanElements: null,
    postMeanElements: null,
    preEncounter: null,
    postEncounter: null,
    screeningDiff: null,
    screeningDiffUnavailableReason: null,
    ...extra,
  });

  it('accepts an option with null burns', () => {
    expect(withOptions([option()])).toEqual([]);
  });

  it('rejects a non-object option', () => {
    expect(withOptions(['x'])).toEqual(['$.maneuverOptions[0]: expected maneuver option']);
  });

  it('flags missing strings and a non-boolean availability flag', () => {
    const errors = withOptions([option({ id: 1, label: undefined, burnParametersAvailable: 'yes' })]);

    expect(errors).toContain('$.maneuverOptions[0].id: expected string');
    expect(errors).toContain('$.maneuverOptions[0].label: expected string');
    expect(errors).toContain('$.maneuverOptions[0].burnParametersAvailable: expected boolean');
  });

  it('accepts valid burns', () => {
    const burn = { epochIso: '2026-10-17T00:00:00.000Z', magnitudeMs: 0.1, inputDeltaVMs: [0, 1, 0] };

    expect(withOptions([option({ burns: [burn] })])).toEqual([]);
  });

  it('names a bad burn, a short delta-v vector and a non-array burn list', () => {
    const badBurns = withOptions([option({ burns: ['x', { epochIso: 'soon', magnitudeMs: 'big', inputDeltaVMs: [1, 2] }] })]);

    expect(badBurns).toContain('$.maneuverOptions[0].burns[0]: expected burn');
    expect(badBurns).toContain('$.maneuverOptions[0].burns[1].epochIso: expected ISO date string');
    expect(badBurns).toContain('$.maneuverOptions[0].burns[1].magnitudeMs: expected number');
    expect(badBurns).toContain('$.maneuverOptions[0].burns[1].inputDeltaVMs: expected [number, number, number]');

    expect(withOptions([option({ burns: 'many' })])).toContain('$.maneuverOptions[0].burns: expected array or null');
    expect(withOptions([option({ burns: [{ epochIso: '2026-10-17T00:00:00.000Z', magnitudeMs: 1, inputDeltaVMs: 'x' }] })])).toContain(
      '$.maneuverOptions[0].burns[0].inputDeltaVMs: expected [number, number, number]'
    );
  });

  it('checks the delta-v total and the unavailable reason', () => {
    const errors = withOptions([option({ totalDeltaVMs: 'lots', screeningDiffUnavailableReason: 3 })]);

    expect(errors).toContain('$.maneuverOptions[0].totalDeltaVMs: expected number or null');
    expect(errors).toContain('$.maneuverOptions[0].screeningDiffUnavailableReason: expected string or null');
  });
});

describe('validateConjunctionAnalysisState screening diff and mission impact', () => {
  const withDiff = (screeningDiff: unknown): string[] => validateConjunctionAnalysisState({ ...baseState(), screeningDiff });
  const withImpact = (missionImpact: unknown): string[] => validateConjunctionAnalysisState({ ...baseState(), missionImpact });

  it('reports a non-object screening diff and a bad header, runs, counts and entries', () => {
    expect(withDiff('nope')).toContain('$.screeningDiff: expected screening diff or null');

    const errors = withDiff({ concernThreshold: 'extreme', movedToleranceMs: 'x', excludedSecondaryIds: 1, preRun: null, postRun: { primaryId: 7 }, counts: 3, entries: 'no' });

    expect(errors).toContain('$.screeningDiff.concernThreshold: expected one of critical, high, medium, low, unknown');
    expect(errors).toContain('$.screeningDiff.tcaMatchToleranceMs: expected number');
    expect(errors).toContain('$.screeningDiff.movedToleranceMs: expected number');
    expect(errors).toContain('$.screeningDiff.excludedSecondaryIds: expected array');
    expect(errors).toContain('$.screeningDiff.preRun: expected object');
    expect(errors).toContain('$.screeningDiff.postRun.primaryId: expected string');
    expect(errors).toContain('$.screeningDiff.counts: expected object');
    expect(errors).toContain('$.screeningDiff.entries: expected array');
  });

  it('reports a non-object entry and bad entry fields', () => {
    const base = { concernThreshold: 'low', tcaMatchToleranceMs: 1, excludedSecondaryIds: [], preRun: {}, postRun: {}, counts: {} };
    const errors = withDiff({ ...base, entries: [3, { status: 'weird', secondaryId: 1, pre: 'x', post: null, missDeltaKm: 'a' }] });

    expect(errors).toContain('$.screeningDiff.entries[0]: expected entry');
    expect(errors).toContain('$.screeningDiff.entries[1].secondaryId: expected string');
    expect(errors).toContain('$.screeningDiff.entries[1].pre: expected screening event or null');
    expect(errors).toContain('$.screeningDiff.entries[1].missDeltaKm: expected number or null');
  });

  it('reports bad mission impact shapes', () => {
    expect(withImpact(null)).toContain('$.missionImpact: expected object');

    const errors = withImpact({ sensorName: 4, passWindows: 'x', notes: 'x', events: 'x' });

    expect(errors).toContain('$.missionImpact.sensorName: expected string or null');
    expect(errors).toContain('$.missionImpact.passWindows: expected array or null');
    expect(errors).toContain('$.missionImpact.notes: expected array');
    expect(errors).toContain('$.missionImpact.events: expected array');
    expect(withImpact({ sensorName: null, passWindows: null, notes: [], events: [3] }).some((e) => e.startsWith('$.missionImpact.events[0]'))).toBe(true);
  });
});
