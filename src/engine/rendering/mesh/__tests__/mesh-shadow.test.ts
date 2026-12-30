import { settingsManager } from '@app/engine/core/engine-settings';
import { AMBIENT_DIRECTIONS, AMBIENT_GRID, ambientDirection, axesAround, shadowQuality } from '@app/engine/rendering/mesh/mesh-shadow';
import { vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';

it('caps high shadows on mobile and respects disabled shadows', () => {
  const { satelliteShadowQuality, isMobileModeEnabled } = settingsManager;
  try {
    settingsManager.satelliteShadowQuality = 'high';
    settingsManager.isMobileModeEnabled = false;
    expect(shadowQuality()).toBe('high');
    settingsManager.isMobileModeEnabled = true;
    expect(shadowQuality()).toBe('low');
    settingsManager.satelliteShadowQuality = 'off';
    expect(shadowQuality()).toBe('off');
  } finally {
    Object.assign(settingsManager, { satelliteShadowQuality, isMobileModeEnabled });
  }
});
describe('shadow directions', () => {
  it('fill the atlas and cover the sphere evenly', () => {
    const all = Array.from({ length: AMBIENT_DIRECTIONS }, (_, i) => ambientDirection(i));
    const sum = all.reduce((a, d) => [a[0] + d[0], a[1] + d[1], a[2] + d[2]], [0, 0, 0]);

    expect(AMBIENT_GRID[0] * AMBIENT_GRID[1]).toBe(AMBIENT_DIRECTIONS);
    expect(Math.hypot(...sum) / AMBIENT_DIRECTIONS).toBeLessThan(0.05);
  });

  it.each([[[0, 0, 1]], [[0, 0, -1]], [[0, 1, 0]], [[1, -2, 0.5]]])('get right-handed perpendicular axes %j', (d) => {
    const z = vec3.normalize(vec3.create(), d as [number, number, number]);
    const axes = axesAround(z);
    const cross = vec3.cross(vec3.create(), axes.x as unknown as vec3, axes.y as unknown as vec3);

    expect(vec3.distance(cross, z)).toBeLessThan(1e-6);
    expect(vec3.length(axes.x as unknown as vec3)).toBeCloseTo(1);
  });
});
