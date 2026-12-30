import { setMeasuredPositionErrors } from '@app/engine/data/satellite-position-error';
/* eslint-disable @typescript-eslint/no-explicit-any */

import { OEM_OBJECT_BRAND } from '@app/engine/objects/oem-object';
import { Planet } from '@app/engine/objects/planet';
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

  it('carries the drag term and the measured position error', () => {
    setMeasuredPositionErrors((sat) => (sat.sccNum === '00005' ? { rss: 2, intervalDays: 0.5 } : null));
    const data = buildColorDataArrays([makeSat({ sccNum: '00005' }), makeSat({ sccNum: '00011' })]);

    setMeasuredPositionErrors(null);
    expect(data.bstar[0]).toBeCloseTo(defaultSat.bstar, 6);
    expect([...data.measuredErrorKm]).toEqual([2, 0]);
    expect([...data.measuredErrorInterval]).toEqual([0.5, 0]);
  });

  it('leaves confidence at 0 when the TLE is too short to hold the digit', () => {
    const data = buildColorDataArrays([makeSat({ tle1: defaultSat.tle1.substring(0, 40) }), makeSat({ tle1: '' })]);

    expect(data.tle1Confidence[0]).toBe(0);
    expect(data.tle1Confidence[1]).toBe(0);
    expect(data.tle1EpochYear[1]).toBe(0);
  });

  it('copies an explicit confidence even when the TLE is too short for the epoch fields', () => {
    const sat = makeSat({ tle1: defaultSat.tle1.substring(0, 20) });

    (sat as any).confidence = 8;
    const data = buildColorDataArrays([sat]);

    expect(data.tle1Confidence[0]).toBe(8);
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

  it('copies the planet color into the special-color slot', () => {
    const planet = new Planet({ id: 5, name: 'Test planet' });

    planet.color = [0.1, 0.2, 0.3, 0.4];
    const data = buildColorDataArrays([makeSat(), planet]);

    expect(Array.from(data.specialColor.slice(4, 8)).map((v) => Math.round(v * 10) / 10)).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(Array.from(data.specialColor.slice(0, 4))).toEqual([0, 0, 0, 0]);
  });

  it('copies the dot color of imported and KeepTrack OEM objects only', () => {
    const oem = (source: string | undefined, color: number[]): Satellite => {
      const sat = makeSat();

      (sat as any)[OEM_OBJECT_BRAND] = true;
      (sat as any).source = source;
      (sat as any).dotColor = color;

      return sat;
    };
    const data = buildColorDataArrays([oem('OEM Import', [1, 0, 0, 1]), oem('KeepTrack', [0, 1, 0, 1]), oem('Other', [0, 0, 1, 1]), oem(undefined, [1, 1, 1, 1])]);

    expect(Array.from(data.specialColor.slice(0, 4))).toEqual([1, 0, 0, 1]);
    expect(Array.from(data.specialColor.slice(4, 8))).toEqual([0, 1, 0, 1]);
    expect(Array.from(data.specialColor.slice(8, 16))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('leaves optional satellite fields at their defaults when the catalog has none', () => {
    const data = buildColorDataArrays([
      makeSat({ apogee: undefined, perigee: undefined, inclination: undefined, eccentricity: undefined, status: '', rcs: undefined, vmag: undefined }),
    ]);

    expect(data.apogee[0]).toBe(0);
    expect(data.perigee[0]).toBe(0);
    expect(data.inclination[0]).toBe(0);
    expect(data.eccentricity[0]).toBe(0);
    expect(data.status[0]).toBe(0);
    expect(Number.isNaN(data.rcs[0])).toBe(true);
    expect(Number.isNaN(data.vmag[0])).toBe(true);
  });

  it('leaves a star color temperature at 0 when it has none', () => {
    const star = makeSat({ colorTemp: undefined });

    star.isStar = () => true;

    expect(buildColorDataArrays([star]).starColorTemp[0]).toBe(0);
  });
});
