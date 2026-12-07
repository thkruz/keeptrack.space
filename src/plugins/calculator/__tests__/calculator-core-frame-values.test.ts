import { ConversionContext, CoordFrame, frameInputToJ2000, j2000ToFrameValues } from '@app/plugins/calculator/calculator-core';
import { EpochUTC } from '@ootk/src/main';

const ctx = (): ConversionContext => {
  const date = new Date('2025-01-01T00:00:00.000Z');

  return { epoch: EpochUTC.fromDateTime(date), date, gmst: 0, sensor: null };
};

const j2000 = () => frameInputToJ2000(CoordFrame.J2000, { x: 6778, y: 100, z: 200, vx: 0, vy: 7.5, vz: 1 }, ctx());

describe('j2000ToFrameValues remaining frames', () => {
  it('returns the J2000 state unchanged', () => {
    expect(j2000ToFrameValues(j2000(), CoordFrame.J2000, ctx())).toEqual({ x: 6778, y: 100, z: 200, vx: 0, vy: 7.5, vz: 1 });
  });

  it('returns ITRF position and velocity that preserve the radius', () => {
    const v = j2000ToFrameValues(j2000(), CoordFrame.ITRF, ctx());

    expect(Object.keys(v).sort((a, b) => a.localeCompare(b))).toEqual(['vx', 'vy', 'vz', 'x', 'y', 'z']);
    expect(Math.hypot(v.x!, v.y!, v.z!)).toBeCloseTo(Math.hypot(6778, 100, 200), 3);
  });

  it('returns TEME position and velocity that preserve the radius', () => {
    const v = j2000ToFrameValues(j2000(), CoordFrame.TEME, ctx());

    expect(Object.keys(v).sort((a, b) => a.localeCompare(b))).toEqual(['vx', 'vy', 'vz', 'x', 'y', 'z']);
    expect(Math.hypot(v.x!, v.y!, v.z!)).toBeCloseTo(Math.hypot(6778, 100, 200), 3);
  });

  it('returns right ascension, declination and range for RADEC', () => {
    const v = j2000ToFrameValues(j2000(), CoordFrame.RADEC, ctx());

    expect(v.range).toBeCloseTo(Math.hypot(6778, 100, 200), 6);
    expect(v.dec).toBeCloseTo((Math.asin(200 / Math.hypot(6778, 100, 200)) * 180) / Math.PI, 2);
    expect(Object.keys(v).sort((a, b) => a.localeCompare(b))).toEqual(['dec', 'ra', 'range']);
  });

  it('returns an empty bag for an unknown frame', () => {
    expect(j2000ToFrameValues(j2000(), 'bogus' as CoordFrame, ctx())).toEqual({});
  });
});
