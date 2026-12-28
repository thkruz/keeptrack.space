import { describe, expect, it } from 'vitest';
import { groundDragScale, isNearGround } from '../camera-ground';

describe('camera near drawn ground', () => {
  it('leaves the camera alone when there is no ground', () => {
    expect(groundDragScale(null, 1)).toBe(1);
    expect(isNearGround(null)).toBe(false);
  });

  it('moves slower the closer the ground is', () => {
    const at = (height: number) => groundDragScale({ height, radius: 1737.4 }, 1);

    expect(at(0.002)).toBeLessThan(at(1));
    expect(at(1)).toBeLessThan(at(50));
    expect(at(0.002)).toBeGreaterThan(0);
  });
});
