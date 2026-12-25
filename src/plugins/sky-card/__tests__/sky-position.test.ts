import { bodyMagnitude, isNamedBody, sightingOf } from '@app/plugins/sky-card/sky-position';

const DATE = new Date('2026-12-26T03:00:00Z');
const CAPE_COD = { latDeg: 41.75, lonDeg: -70.54, altKm: 0.08 };
const POLARIS = { kind: 'fixed', raDeg: 37.9546, decDeg: 89.2641 } as const;
const ACRUX = { kind: 'fixed', raDeg: 186.6496, decDeg: -63.0991 } as const;
const RIGEL = { kind: 'fixed', raDeg: 78.6345, decDeg: -8.2016 } as const;

describe('sightingOf', () => {
  it('finds Polaris due north at the height of the latitude, and it never sets', () => {
    const { constellation, local } = sightingOf(POLARIS, CAPE_COD, DATE)!;

    expect(constellation).toBe('Ursa Minor');
    expect(Math.abs(local!.altitudeDeg - 41.75)).toBeLessThan(1);
    expect(Math.abs(((local!.azimuthDeg + 180) % 360) - 180)).toBeLessThan(1.5);
    expect(local!.visibility).toBe('alwaysUp');
  });

  it('says a far southern star never rises in Massachusetts', () => {
    expect(sightingOf(ACRUX, CAPE_COD, DATE)!.local).toMatchObject({ visibility: 'neverUp', riseMs: null, setMs: null });
  });

  it('gives the next rise and set, with the star on the horizon at those times', () => {
    const { local } = sightingOf(RIGEL, CAPE_COD, DATE)!;

    expect(local!.visibility).toBe('both');
    for (const [time, isEast] of [
      [local!.riseMs!, true],
      [local!.setMs!, false],
    ] as const) {
      expect(time).toBeGreaterThan(DATE.getTime());
      const then = sightingOf(RIGEL, CAPE_COD, new Date(time))!.local!;

      expect(Math.abs(then.altitudeDeg)).toBeLessThan(0.7);
      expect(then.azimuthDeg < 180).toBe(isEast);
    }
  });

  it('knows the constellation without a sensor, and nothing at all without a position', () => {
    expect(sightingOf(RIGEL, null, DATE)).toEqual({ constellation: 'Orion', local: null });
    expect(sightingOf({ kind: 'followed', read: () => null }, CAPE_COD, DATE)).toBeNull();
  });

  it('reads a followed position as a direction from the Earth', () => {
    const d = [Math.cos(-0.1431) * Math.cos(1.3724), Math.cos(-0.1431) * Math.sin(1.3724), Math.sin(-0.1431)].map((v) => v * 1e9);

    expect(sightingOf({ kind: 'followed', read: () => d }, null, DATE)!.constellation).toBe('Orion');
  });

  it('follows solar system bodies: the Sun is in Sagittarius after the solstice', () => {
    expect(sightingOf({ kind: 'solarSystem', name: 'Sun' }, null, DATE)!.constellation).toBe('Sagittarius');
    expect(isNamedBody('Mars')).toBe(true);
    expect(isNamedBody('Ceres')).toBe(false);
    expect(bodyMagnitude('Sun', DATE)).toBeCloseTo(-26.7, 0);
    expect(bodyMagnitude('Jupiter', DATE)).toBeLessThan(-1.5);
  });
});
