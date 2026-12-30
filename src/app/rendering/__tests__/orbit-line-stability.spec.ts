import { expect, test } from '@test/e2e/coverage';
import { waitForAppReady } from '@test/e2e/keeptrack-fixtures';

/**
 * Regression guard for the anchor-relative orbit-line fix (see the memory note
 * `orbit-line-anchor-relative` and scripts/orbit-diagnostics/). In ECF mode a
 * zoomed-in geostationary satellite's orbit line used to shiver because its
 * vertices were full-magnitude (~42164 km) float32 values re-rolling their ~4 m
 * rounding every frame. The fix stores the line RELATIVE to a float64 anchor and
 * patches the head vertex onto the dot each frame. This test asserts both
 * structural properties on the real, running app - the unit test
 * (src/engine/math/__tests__/orbit-anchor-math.test.ts) covers the float
 * precision itself.
 */

// Mirror of rotateEcefToEciZ / the vertex shader's ecefToEciCS.
const rotateEcefToEciZ = (x: number, y: number, z: number, c: number, s: number): [number, number, number] => [x * c - y * s, x * s + y * c, z];

type Point = [number, number, number];
type Path = { points: Float32Array };
type Options = { offset: Point; headOffset: Point; head: Point | null; isEarthFixed: boolean };

interface EvalApi {
  getCatalogManager(): { objectCache: ({ id?: number; isSatellite?: () => boolean } | null)[] };
  getDotsManager(): { positionData: Float32Array | null; getRenderedPositionArray(i: number): number[] };
  getOrbitManager(): { paths_: Map<number, Path>; orbitAnchors_: Map<number, number[]> };
  getRenderer(): { threeHost: { lines: { path(line: Path, options: Options): void } } };
  getTimeManager(): { changePropRate(n: number): void; gmst: number };
  getPluginByName(name: string): { selectSat(id: number): void };
}
type EvalWindow = { keepTrack: { api: EvalApi } };

interface FrameSample {
  gmst: number;
  anchor: [number, number, number];
  head: Point;
  rotated: Point;
  earthFixed: boolean;
  mid: [number, number, number];
  dot: [number, number, number];
}

test.describe('Orbit-line ECF stability', () => {
  test('a selected geostationary satellite draws an anchor-relative line glued to its dot', async ({ page }) => {
    await waitForAppReady(page, {
      query: 'renderer=webgl2',
      settings: { noCatalogOnLoad: false, isOrbitCruncherInEcf: true, isDisableLoginGate: true },
    });

    // Wait for the catalog and the position cruncher to populate.
    await page.waitForFunction(() => (window as unknown as EvalWindow).keepTrack.api.getCatalogManager().objectCache.length > 1000, { timeout: 40_000 });
    await page.waitForFunction(
      () => {
        const pd = (window as unknown as EvalWindow).keepTrack.api.getDotsManager().positionData;

        return !!pd && pd.length > 3;
      },
      { timeout: 20_000 }
    );
    await page.waitForTimeout(4_000);

    // Find a near-equatorial geostationary satellite by position magnitude (robust
    // to catalog contents; avoids depending on orbital-element getters).
    const geoId = await page.evaluate(() => {
      const api = (window as unknown as EvalWindow).keepTrack.api;
      const cat = api.getCatalogManager();
      const pd = api.getDotsManager().positionData;

      if (!pd) {
        return -1;
      }
      const count = Math.floor(pd.length / 3);

      for (let i = 0; i < count; i++) {
        const r = Math.hypot(pd[i * 3], pd[i * 3 + 1], pd[i * 3 + 2]);
        const obj = cat.objectCache[i];

        // GEO altitude (~42164 km radius) and near-equatorial (low |z|, so a clean figure).
        if (r > 41500 && r < 42800 && Math.abs(pd[i * 3 + 2]) < 2000 && obj?.isSatellite?.()) {
          return obj.id ?? i;
        }
      }

      return -1;
    });

    expect(geoId, 'a geostationary satellite should exist in the catalog').toBeGreaterThanOrEqual(0);

    await page.evaluate((id) => {
      const api = (window as unknown as EvalWindow).keepTrack.api;

      api.getPluginByName('SelectSatManager').selectSat(id);
      api.getTimeManager().changePropRate(1);
    }, geoId);
    await page.waitForTimeout(2_500);

    // Observe the path at submission time, before the dot or the world shift changes.
    const samples = await page.evaluate(async (id) => {
      const api = (window as unknown as EvalWindow).keepTrack.api;
      const om = api.getOrbitManager();
      const layer = api.getRenderer().threeHost.lines;
      const original = layer.path;
      const out: FrameSample[] = [];

      layer.path = function (path, options) {
        original.call(this, path, options);
        const anchor = om.orbitAnchors_.get(id);

        if (path !== om.paths_.get(id) || !anchor || !options.head || path.points.length < 8) {
          return;
        }
        const { head, offset, headOffset } = options;
        const dot = api.getDotsManager().getRenderedPositionArray(id);
        const m = 4 * Math.floor(path.points.length / 8);

        out.push({
          gmst: api.getTimeManager().gmst,
          anchor: [anchor[0], anchor[1], anchor[2]],
          head: [...head],
          rotated: [offset[0] - headOffset[0], offset[1] - headOffset[1], offset[2] - headOffset[2]],
          earthFixed: options.isEarthFixed,
          mid: [path.points[m], path.points[m + 1], path.points[m + 2]],
          dot: [dot[0], dot[1], dot[2]],
        });
      };
      try {
        for (let frame = 0; frame < 120 && out.length < 10; frame++) {
          await new Promise(requestAnimationFrame);
        }
      } finally {
        layer.path = original;
      }

      return out;
    }, geoId);

    expect(samples.length, 'orbit buffer should have populated for the selected sat').toBeGreaterThan(2);

    let maxGapKm = 0;

    for (const s of samples) {
      const anchorMag = Math.hypot(s.anchor[0], s.anchor[1], s.anchor[2]);
      const headRelMag = Math.hypot(s.head[0] - s.rotated[0], s.head[1] - s.rotated[1], s.head[2] - s.rotated[2]);
      const midRelMag = Math.hypot(s.mid[0], s.mid[1], s.mid[2]);

      // (1) The buffer is anchor-relative, not absolute: the anchor sits at GEO
      // magnitude while the stored vertices are small offsets from it (a
      // regression to absolute buffers would put ~42164 km into every vertex).
      expect(anchorMag).toBeGreaterThan(40_000);
      expect(headRelMag).toBeLessThan(2_000);
      expect(midRelMag).toBeLessThan(15_000);

      expect(s.earthFixed).toBe(true);
      const now = rotateEcefToEciZ(s.anchor[0], s.anchor[1], s.anchor[2], Math.cos(s.gmst), Math.sin(s.gmst));

      expect(Math.hypot(...now.map((value, i) => value - s.rotated[i]))).toBeLessThan(0.001);
      const gap = Math.hypot(...s.head.map((value, i) => value - s.dot[i]));

      maxGapKm = Math.max(maxGapKm, gap);
    }

    // Sub-metre in practice; a loose bound catches a broken anchor rotation or a
    // head no longer pinned to the dot without flaking on cruncher-update timing.
    expect(maxGapKm).toBeLessThan(0.1);
  });
});
