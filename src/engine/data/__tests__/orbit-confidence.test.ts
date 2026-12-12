import { Satellite } from '@ootk/src/main';
import { TleLine1, TleLine2 } from '@ootk/src/types/types';
import { CONFIDENCE_THRESHOLDS, confidenceBand, confidenceFromTle1, getConfidence, normalizeConfidence } from '../orbit-confidence';
import '../satellite-confidence';

const TLE1 = '1 25544U 98067A   24012.45000000  .00016717  00000-0  10270-3 0  9993' as TleLine1;
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537' as TleLine2;
const stamp = (tle1: string, digit: number) => `${tle1.substring(0, 64)}${digit}${tle1.substring(65)}` as TleLine1;

describe('orbit confidence thresholds', () => {
  it('keeps one cut-off per band', () => {
    expect(CONFIDENCE_THRESHOLDS).toEqual({ high: 7, medium: 4 });
  });

  it.each([
    [0, 'low'],
    [3, 'low'],
    [4, 'medium'],
    [6, 'medium'],
    [7, 'high'],
    [9, 'high'],
  ] as const)('score %i is %s', (score, band) => {
    expect(confidenceBand(score)).toBe(band);
  });

  it('normalizes junk to the scale', () => {
    expect(normalizeConfidence(Number.NaN)).toBe(0);
    expect(normalizeConfidence(42)).toBe(9);
    expect(normalizeConfidence(-3)).toBe(0);
    expect(normalizeConfidence('x')).toBe(0);
    expect(confidenceFromTle1('short')).toBe(0);
  });
});

describe('Satellite.confidence', () => {
  it('is read from a stamped TLE', () => {
    const sat = new Satellite({ tle1: stamp(TLE1, 9), tle2: TLE2, name: 'ISS' });

    expect(sat.confidence).toBe(9);
    expect(confidenceBand(sat.confidence)).toBe('high');
  });

  it('follows editTle', () => {
    const sat = new Satellite({ tle1: stamp(TLE1, 9), tle2: TLE2 });

    sat.editTle(stamp(TLE1, 4), TLE2);
    expect(sat.confidence).toBe(4);
  });

  it('is set for OMM objects', () => {
    const sat = Satellite.fromOmm({
      OBJECT_NAME: 'OMM SAT',
      OBJECT_ID: '1998-067A',
      EPOCH: '2024-01-12T10:48:42.611488',
      MEAN_MOTION: 15.5,
      ECCENTRICITY: 0.0001137,
      INCLINATION: 51.6415,
      RA_OF_ASC_NODE: 161.8339,
      ARG_OF_PERICENTER: 35.9781,
      MEAN_ANOMALY: 54.7009,
      EPHEMERIS_TYPE: 0,
      CLASSIFICATION_TYPE: 'U',
      ELEMENT_SET_NO: 999,
      REV_AT_EPOCH: 1,
      BSTAR: 0.00003879,
      MEAN_MOTION_DOT: 0,
      MEAN_MOTION_DDOT: 0,
      NORAD_CAT_ID: '25544',
    });

    expect(sat.confidence).toBeGreaterThanOrEqual(0);
    expect(sat.confidence).toBeLessThanOrEqual(9);
    expect(sat.confidence).toBe(confidenceFromTle1(sat.tle1));
  });

  it('is settable for custom objects and the override is dropped when the elements change', () => {
    const sat = new Satellite({ tle1: stamp(TLE1, 5), tle2: TLE2, name: 'CUSTOM' });

    sat.confidence = 8;
    expect(sat.confidence).toBe(8);
    sat.confidence = 99;
    expect(sat.confidence).toBe(9);
    sat.editTle(stamp(TLE1, 2), TLE2);
    expect(sat.confidence).toBe(2);
  });

  it('drops the override when only tle2 is edited', () => {
    const sat = new Satellite({ tle1: stamp(TLE1, 5), tle2: TLE2 });

    sat.confidence = 8;
    sat.editTle(stamp(TLE1, 5), TLE2.replace('51.6416', '51.6417') as TleLine2);
    expect(sat.confidence).toBe(5);
    sat.tle2 = TLE2;
    expect(sat.confidence).toBe(5);
  });

  it('does not bring the override back when tle1 is changed and restored', () => {
    const sat = new Satellite({ tle1: stamp(TLE1, 5), tle2: TLE2 });

    sat.confidence = 8;
    sat.tle1 = stamp(TLE1, 2);
    expect(sat.confidence).toBe(2);
    sat.tle1 = stamp(TLE1, 5);
    expect(sat.confidence).toBe(5);

    sat.confidence = 8;
    sat.editTle(stamp(TLE1, 2), TLE2);
    sat.editTle(stamp(TLE1, 5), TLE2);
    expect(sat.confidence).toBe(5);
  });

  it('getConfidence falls back to the TLE for plain objects', () => {
    expect(getConfidence({ tle1: stamp(TLE1, 6) })).toBe(6);
    expect(getConfidence({ confidence: 3, tle1: stamp(TLE1, 6) })).toBe(3);
    expect(getConfidence(null)).toBe(0);
  });
});
