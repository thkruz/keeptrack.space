/* eslint-disable @typescript-eslint/no-explicit-any */
import { CountryCode, ObjFlags } from '@app/engine/rendering/color-worker/color-data-arrays';
import { buildColorDataArrays } from '@app/engine/rendering/color-worker/color-data-builder';
import { Satellite, SpaceObjectType } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { describe, expect, it } from 'vitest';

const withConfidenceDigit = (digit: string): string => {
  const tle1 = defaultSat.tle1;

  return `${tle1.substring(0, 64)}${digit}${tle1.substring(65)}`;
};

const makeSat = (patch: Record<string, unknown> = {}): Satellite => {
  const sat = defaultSat.clone();

  Object.assign(sat, patch);

  return sat;
};

describe('buildColorDataArrays', () => {
  it('sizes every array to the object count and defaults rcs/vmag to NaN', () => {
    const data = buildColorDataArrays([makeSat({ rcs: null, vmag: null }), makeSat({ rcs: null, vmag: null })]);

    expect(data.numObjects).toBe(2);
    expect(data.type.length).toBe(2);
    expect(data.specialColor.length).toBe(8);
    expect(Number.isNaN(data.rcs[0])).toBe(true);
    expect(Number.isNaN(data.vmag[1])).toBe(true);
  });

  it('skips empty slots and leaves their defaults', () => {
    const data = buildColorDataArrays([undefined as any, makeSat({ country: 'US' })]);

    expect(data.country[0]).toBe(0);
    expect(data.active[0]).toBe(0);
    expect(Number.isNaN(data.rcs[0])).toBe(true);
    expect(data.country[1]).toBe(CountryCode.US);
  });

  it('copies orbital elements, rcs, vmag and the status char code', () => {
    const sat = makeSat({ apogee: 500, perigee: 400, inclination: 51.6, eccentricity: 0.001, rcs: 12.5, vmag: 3.2, status: 'D' });
    const data = buildColorDataArrays([sat]);

    expect(data.apogee[0]).toBeCloseTo(500);
    expect(data.perigee[0]).toBeCloseTo(400);
    expect(data.inclination[0]).toBeCloseTo(51.6, 3);
    expect(data.rcs[0]).toBeCloseTo(12.5);
    expect(data.vmag[0]).toBeCloseTo(3.2);
    expect(data.status[0]).toBe('D'.charCodeAt(0));
  });

  it('reads the confidence digit from TLE line 1 and the epoch fields', () => {
    const data = buildColorDataArrays([makeSat({ tle1: withConfidenceDigit('8') }), makeSat({ tle1: withConfidenceDigit('3') })]);

    expect(data.tle1Confidence[0]).toBe(8);
    expect(data.tle1Confidence[1]).toBe(3);
    expect(data.tle1EpochYear[0]).toBe(parseInt(defaultSat.tle1.substring(18, 20), 10));
    expect(data.tle1EpochDay[0]).toBeCloseTo(parseFloat(defaultSat.tle1.substring(20, 32)), 3);
  });

  it('leaves confidence at 0 when the TLE is too short to hold the digit', () => {
    const data = buildColorDataArrays([makeSat({ tle1: defaultSat.tle1.substring(0, 40) }), makeSat({ tle1: '' })]);

    expect(data.tle1Confidence[0]).toBe(0);
    expect(data.tle1Confidence[1]).toBe(0);
    expect(data.tle1EpochYear[1]).toBe(0);
  });

  it('flags stars and stores their color temperature', () => {
    const star = makeSat({ type: SpaceObjectType.STAR, colorTemp: 5800 });

    star.isStar = () => true;
    const data = buildColorDataArrays([star]);

    expect(data.starColorTemp[0]).toBe(5800);
    expect(data.objFlags[0] & ObjFlags.IS_STAR).toBeTruthy();
  });

  it('records the active flag for missiles', () => {
    const active = makeSat();
    const inactive = makeSat();

    active.isMissile = () => true;
    inactive.isMissile = () => true;
    (active as any).active = true;
    (inactive as any).active = false;
    const data = buildColorDataArrays([active, inactive]);

    expect(data.active[0]).toBe(1);
    expect(data.active[1]).toBe(0);
  });
});
