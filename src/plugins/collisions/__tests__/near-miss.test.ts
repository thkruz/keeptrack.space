import { describe, expect, it } from 'vitest';
import { type Body, bodySize, envelope, isInternal, type Pass, parseScreen, views } from '../near-miss';

const first: Body = { id: 51000, name: 'STARLINK-1234', status: '+', gcatOwner: 'SPXS', lengthM: 3, diameterM: 4, spanM: 12 };
const second: Body = { id: 100001, name: 'STARLINK-12345 [DTC]', status: '+', gcatOwner: 'SPXS' };
const other: Body = { id: 101003, name: 'TEST', status: '+' };
const pass: Pass = { a: first.id, b: second.id, utc: '2026-11-04T00:02:00.000Z', missM: 50, speedMps: 100, radiusM: 20, pMax: 0.1 };
const slow = { ...pass, speedMps: 99.99, pMax: null, utc: '2026-11-04T00:03:00.000Z' };
const sample = {
  schema: 'keeptrack.close-approaches/1',
  source: 'mixed',
  cutoff: '2026-11-03T23:55:50.000Z',
  start: '2026-11-04T00:00:00.000Z',
  end: '2026-11-11T00:00:00.000Z',
  objects: [first, second, other],
  events: [slow, { ...slow, a: second.id, b: first.id, missM: 15, utc: '2026-11-04T00:04:00.000Z' }, { ...pass, b: other.id, pMax: 0.02, radiusM: 11 }, pass],
};

describe('KeepTrack close approaches', () => {
  it('uses measured extents and documents missing sizes', () => {
    expect(envelope(first)).toEqual({ radiusM: 6.5, basis: 'dimensions' });
    expect(bodySize(first)).toEqual({ radiusM: 10, basis: 'fleet' });
    expect(bodySize(second)).toEqual({ radiusM: 10, basis: 'fleet' });
    expect(bodySize(other)).toEqual({ radiusM: 1, basis: 'fallback' });
    expect(bodySize({ ...other, lengthM: 2 }).basis).toBe('partial');
    expect(bodySize({ ...other, id: 20580 }).radiusM).toBeCloseTo(Math.hypot(13.2, 18.4, 4.2) / 2);
    expect(bodySize({ ...other, id: 25544 }).radiusM).toBeGreaterThan(54);
  });
  it('does not treat a long tether as a solid sphere', () => {
    expect(bodySize({ ...first, name: 'TETHER', spanM: 1000, slender: true })).toEqual({ radiusM: 2.5, basis: 'body' });
  });
  it('uses explicit operational families, including six-digit IDs', () => {
    expect(isInternal(first, second)).toBe(true);
    expect(isInternal({ ...first, id: 510000 }, { ...second, id: 3 })).toBe(true);
    expect(isInternal({ ...first, name: 'ONEWEB-0040', gcatOwner: 'ONEWEB' }, { ...second, name: 'ONEWEB-123', gcatOwner: 'ONEWEBN' })).toBe(true);
    expect(isInternal(first, { ...second, gcatOwner: undefined })).toBe(false);
    expect(isInternal(first, { ...second, gcatOwner: 'ONEWEB' })).toBe(false);
    for (const body of [other, { ...second, status: 'P' }, { ...second, status: '' }, { ...second, name: 'STARLINK-1 DEB' }, { ...second, name: 'ONEWEB-2' }]) {
      expect(isInternal(first, body)).toBe(false);
    }
  });
  it('retains both fleet categories and groups reciprocal slow passes without scoring them', () => {
    const data = views(parseScreen(sample));

    expect(data.all.map((x) => x.b)).toEqual([second.id, other.id]);
    expect(data.internal).toEqual([pass]);
    expect(data.other.map((x) => x.b)).toEqual([other.id]);
    expect(data.slow).toHaveLength(1);
    expect(data.slow[0].map((x) => x.missM)).toEqual([15, 50]);
    expect(data.slow[0].every((x) => x.pMax === null)).toBe(true);
  });
  it('rejects bad metadata and incompatible or duplicate encounters', () => {
    for (const value of [
      null,
      [],
      { ...sample, schema: 'old' },
      { ...sample, end: sample.start },
      { ...sample, objects: [first, first] },
      { ...sample, objects: [{ ...first, spanM: -1 }, second, other] },
      { ...sample, events: [pass, { ...pass, a: pass.b, b: pass.a }] },
    ]) {
      expect(() => parseScreen(value)).toThrow();
    }
    for (const change of [
      { pMax: null },
      { radiusM: 25 },
      { pMax: 2 },
      { speedMps: 99 },
      { speedMps: -3 },
      { missM: -1 },
      { missM: 5100 },
      { utc: sample.end },
      { utc: 'bad' },
      { b: pass.a },
      { b: 222222 },
    ]) {
      expect(() => parseScreen({ ...sample, events: [{ ...pass, ...change }] })).toThrow();
    }
  });
});

it('checks GP payload and owner membership without inventing an operational status', () => {
  const pair = [first, second].map((body) => ({ ...body, status: '', gpPayload: true }));
  const gp = { ...sample, source: 'spacetrack-gp', objects: pair, events: [pass] };

  expect(views(parseScreen(gp)).internal).toEqual([pass]);
  pair[1].gpPayload = false;
  expect(views(parseScreen(gp)).other).toEqual([pass]);
  expect(() => parseScreen({ ...gp, source: 'mixed' })).toThrow();
});
