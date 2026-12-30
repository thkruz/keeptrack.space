import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { AutoExposure } from '../auto-exposure';
import { Bloom } from '../bloom';
import { DepthOfField } from '../depth-of-field';
import type { PictureInput } from '../pass';
import { TemporalSmoothing } from '../temporal-smoothing';

const picture = { texture: new THREE.Texture(), width: 1920, height: 1080 } as PictureInput;
const viewDepth = <T>(depth: T) => depth;

/** Pixels of all render targets that an effect owns */
const pixels = (effect: object): number =>
  Object.values(effect)
    .flat()
    .filter((value): value is THREE.RenderTarget => value instanceof THREE.RenderTarget)
    .reduce((sum, { width, height }) => sum + width * height, 0);

describe('An effect that is off', () => {
  it.each([
    ['smoothing', () => new TemporalSmoothing({ viewDepth, lastClip: () => null } as never), { depth: picture, jitter: [0, 0], width: 1920, height: 1080, hasHistory: true }],
    ['focus', () => new DepthOfField({ viewDepth } as never), { depth: picture, subject: 0, focus: 1, radius: 1, gamma: 1 }],
    ['exposure', () => new AutoExposure(), { gamma: 1, key: 1, strength: 1, minEv: 0, maxEv: 1, dimRate: 1, brightenRate: 1, nowMs: 0 }],
    ['bloom', () => new Bloom(), { exposure: null, gain: 1, gamma: 1, threshold: 1, radius: 1 }],
  ] as const)('gives back the memory of its pictures: %s', (_name, make, input) => {
    const effect = make();
    const update = () => effect.update({ color: picture, ...input } as never);

    update();
    const full = pixels(effect);

    expect(full).toBeGreaterThan(10_000);
    effect.rest();
    expect(pixels(effect)).toBeLessThan(10);
    update();
    expect(pixels(effect)).toBe(full);
  });
});
