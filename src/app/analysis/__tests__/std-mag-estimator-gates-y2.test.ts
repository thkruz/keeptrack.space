import { deriveCrossSectionAreaM2 } from '@app/app/analysis/std-mag-estimator';
import { Satellite } from '@ootk/src/main';
import { describe, expect, it } from 'vitest';

const sat = (fields: Record<string, unknown>): Satellite => ({ rcs: null, ...fields }) as unknown as Satellite;

describe('parseLeadingNumber via deriveCrossSectionAreaM2 (gates y2)', () => {
  it('reads the leading number of a free-form string', () => {
    expect(deriveCrossSectionAreaM2(sat({ length: '3.5 m', diameter: '2 m x 4' }))).toBeCloseTo(7, 9);
  });

  it('accepts plain positive numbers', () => {
    expect(deriveCrossSectionAreaM2(sat({ length: 2, span: 5 }))).toBe(10);
  });

  it('treats zero, negative and non-finite numbers as missing', () => {
    expect(deriveCrossSectionAreaM2(sat({ length: 0, diameter: Number.NaN, span: -3 }))).toBeNull();
    expect(deriveCrossSectionAreaM2(sat({ diameter: Number.POSITIVE_INFINITY }))).toBeNull();
  });

  it('treats empty, non-numeric, zero and negative strings as missing', () => {
    expect(deriveCrossSectionAreaM2(sat({ length: '', diameter: 'n/a', span: '0 m' }))).toBeNull();
    expect(deriveCrossSectionAreaM2(sat({ diameter: '-4 m' }))).toBeNull();
  });

  it('treats null and undefined as missing and falls back to the radar cross section', () => {
    expect(deriveCrossSectionAreaM2(sat({ length: null, diameter: undefined, rcs: 1.5 }))).toBe(1.5);
  });

  it('uses the circular end-on area when only a diameter is known', () => {
    expect(deriveCrossSectionAreaM2(sat({ diameter: '2' }))).toBeCloseTo(Math.PI, 9);
  });
});
