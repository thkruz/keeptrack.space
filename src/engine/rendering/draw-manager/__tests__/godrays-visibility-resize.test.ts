/* eslint-disable dot-notation */
import { Godrays } from '@app/engine/rendering/draw-manager/godrays';
import { mat4 } from 'gl-matrix';

const persp = () => {
  const p = mat4.create();

  // clip.w = -z (camera looks down -Z), x and y pass through
  p[11] = -1;
  p[15] = 0;

  return p;
};

const make = (sunPos: number[], loaded = true) => {
  const g = new Godrays();

  g['isLoaded_'] = loaded;
  g['sun_'] = { position: sunPos } as never;

  return g;
};

describe('Godrays.isSunPotentiallyVisible', () => {
  it('keeps the chain running before init', () => {
    expect(make([100, 100, -1], false).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
  });

  it('keeps the chain running when the sun is behind the camera', () => {
    expect(make([100, 100, 5]).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
  });

  it('is true for a sun at screen centre and inside the margin band', () => {
    expect(make([0, 0, -10]).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
    // ndc 1.4 -> screen 1.2, inside the 0.25 margin
    expect(make([14, 0, -10]).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
  });

  it.each([
    ['right', [30, 0, -10]],
    ['left', [-30, 0, -10]],
    ['above', [0, 30, -10]],
    ['below', [0, -30, -10]],
  ])('is false when the sun is far off the %s edge', (_name, pos) => {
    expect(make(pos).isSunPotentiallyVisible(persp(), mat4.create())).toBe(false);
  });
});
