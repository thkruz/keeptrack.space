import type { Scene } from '@app/engine/core/scene';
import type { InputManager } from '@app/engine/input/input-manager';
import type { DotsManager } from '@app/engine/rendering/dots-manager';
import type { ViewportLayout } from '@app/engine/rendering/viewport';
import type { ViewportManager } from '@app/engine/rendering/viewport-manager';
import type { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { expect, test } from '@test/e2e/coverage';
import { expectCleanBoot, waitForAppReady } from '@test/e2e/keeptrack-fixtures';

type AppWindow = {
  keepTrack: {
    api: {
      getRenderer(): WebGLRenderer;
      getViewportManager(): ViewportManager;
      getInputManager(): InputManager;
      getDotsManager(): DotsManager;
      getScene(): Scene;
      getCatalogManager(): { sccNum2Id(scc: string): number | null };
    };
  };
};

/** Aims at dots in front of and behind the Earth in every pane. Runs in the page. */
const pickDots = async () => {
  const { api } = (window as unknown as AppWindow).keepTrack;
  const { drawingBufferWidth, drawingBufferHeight } = api.getRenderer().gl;
  const positions = api.getDotsManager().positionData;
  const shift = api.getScene().worldShift;
  const pick = (x: number, y: number) =>
    new Promise<number>((resolve) => {
      api.getInputManager().requestSatIdFromCoord(Math.floor(x), drawingBufferHeight - 1 - Math.floor(y), resolve, true);
    });
  // Right after the satellites load, a busy computer needs a moment before any dot can be picked.
  const deadline = performance.now() + 15_000;
  let isPickReady = false;
  const result: { front: number; frontHits: number; behind: number; behindHits: number }[] = [];

  for (const { camera, rect } of api.getViewportManager().viewports) {
    const [p, v] = [camera.projectionMatrix, camera.matrixWorldInverse];
    const pane = api.getViewportManager().isMultiViewActive() ? rect : { x: 0, y: 0, width: drawingBufferWidth, height: drawingBufferHeight };
    const times = (m: ArrayLike<number>, q: number[]) => [0, 1, 2, 3].map((r) => m[r] * q[0] + m[r + 4] * q[1] + m[r + 8] * q[2] + m[r + 12] * q[3]);
    const earth = times(v, [shift[0], shift[1], shift[2], 1]);
    const toPixel = (id: number) => {
      const seen = times(v, [0, 1, 2].map((k) => positions[id * 3 + k] + shift[k]).concat(1));
      const clip = times(p, seen);

      return { seen, w: clip[3], x: pane.x + ((clip[0] / clip[3] + 1) * pane.width) / 2, y: pane.y + ((clip[1] / clip[3] + 1) * pane.height) / 2 };
    };
    const counts = { front: 0, frontHits: 0, behind: 0, behindHits: 0 };

    for (let id = 0; id < positions.length / 3; id++) {
      const at = [0, 1, 2].map((k) => positions[id * 3 + k]);
      const radius = Math.hypot(...at);

      if (!(radius > 6500 && radius < 50000)) {
        continue;
      }
      const { seen, w, x, y } = toPixel(id);
      const edge = 20;

      if (w <= 0 || x < pane.x + edge || x > pane.x + pane.width - edge || y < pane.y + edge || y > pane.y + pane.height - edge) {
        continue;
      }
      const distance = Math.hypot(seen[0], seen[1], seen[2]);
      const along = (seen[0] * earth[0] + seen[1] * earth[1] + seen[2] * earth[2]) / distance;
      const miss = Math.sqrt(Math.max(0, earth[0] ** 2 + earth[1] ** 2 + earth[2] ** 2 - along ** 2));
      const isOverEarth = miss < 5500;
      const half = isOverEarth ? Math.sqrt(6378 ** 2 - miss ** 2) : 0;
      let kind: 'front' | 'behind' | null = null;

      if (isOverEarth && distance < along - half) {
        kind = 'front';
      } else if (isOverEarth && distance > along + half) {
        kind = 'behind';
      }
      if (!kind || counts[kind] >= 25) {
        continue;
      }
      let found = await pick(x, y);

      while (kind === 'front' && !isPickReady && found < 0 && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        found = await pick(x, y);
      }
      isPickReady ||= found >= 0;

      counts[kind]++;
      if (kind === 'behind') {
        counts.behindHits += found === id ? 1 : 0;
      } else if (found >= 0) {
        // Another dot can cover this one, but then its middle is within the size of a dot.
        const other = toPixel(found);

        counts.frontHits += Math.hypot(other.x - x, other.y - y) < 6 ? 1 : 0;
      }
    }
    result.push(counts);
  }

  return result;
};

/*
 * three.js draws into the engine's canvas through private functions of three.js (share-webgpu.ts). Run this with every
 * three.js update: a changed private function shows up here as wrong pixels.
 */
test.describe('three.js beside the engine', () => {
  for (const backend of ['webgl2', 'webgpu'] as const) {
    test(`shares picture, depth and state on ${backend}${backend === 'webgpu' ? ' @local' : ''}`, async ({ page }) => {
      await waitForAppReady(page, { query: `three=1&renderer=${backend}&rate=0` });

      const result = await page.evaluate(async () => {
        const { gl, threeHost } = (window as unknown as AppWindow).keepTrack.api.getRenderer();

        return { isWebGpu: !(gl instanceof WebGL2RenderingContext), isHostWebGpu: threeHost?.isWebGpu, rows: await threeHost?.check() };
      });

      expect(result.isWebGpu, `the engine runs on ${backend}`).toBe(backend === 'webgpu');
      expect(result.isHostWebGpu, 'three.js runs on the same graphics API').toBe(result.isWebGpu);
      expect(result.rows?.length).toBe(39);
      expect(result.rows?.filter((row) => !row.isOk)).toEqual([]);
      expectCleanBoot(page);
    });
  }

  for (const backend of ['webgl2', 'webgpu'] as const) {
    test(`picks the dot under the pointer on ${backend}${backend === 'webgpu' ? ' @local' : ''}`, async ({ page }) => {
      await waitForAppReady(page, { query: `three=1&renderer=${backend}&rate=0`, settings: { noCatalogOnLoad: false, isDisableLoginGate: true } });

      // The satellites arrive after the app is ready.
      await page.waitForFunction(() => (window as unknown as AppWindow).keepTrack.api.getCatalogManager().sccNum2Id('25544') !== null, undefined, { timeout: 40_000 });
      for (const layout of ['single', 'split-h']) {
        await page.evaluate((name) => {
          const { api } = (window as unknown as AppWindow).keepTrack;

          api.getViewportManager().setLayout(name as ViewportLayout);
          for (const { camera } of api.getViewportManager().viewports) {
            camera.autoRotate(false);
          }
        }, layout);
        await page.waitForTimeout(2000);
        const panes = await page.evaluate(pickDots);

        expect(panes).toHaveLength(layout === 'single' ? 1 : 2);
        for (const { front, frontHits, behind, behindHits } of panes) {
          expect(front, 'dots in front of the Earth to try').toBeGreaterThan(5);
          expect(behind, 'dots behind the Earth to try').toBeGreaterThan(5);
          expect(frontHits / front, `${layout}: dots in front that were found`).toBeGreaterThan(0.85);
          expect(behindHits, `${layout}: dots behind the Earth that were found`).toBe(0);
        }
      }
      expectCleanBoot(page);
    });
  }

  test('is on by default', async ({ page }) => {
    await waitForAppReady(page);

    expect(await page.evaluate(() => Boolean((window as unknown as AppWindow).keepTrack.api.getRenderer().threeHost))).toBe(true);
  });

  test('is not loaded with ?three=0', async ({ page }) => {
    await waitForAppReady(page, { query: 'three=0' });

    expect(await page.evaluate(() => (window as unknown as AppWindow).keepTrack.api.getRenderer().threeHost)).toBeNull();
    expect(await page.evaluate(() => (globalThis as unknown as { __THREE__?: string }).__THREE__)).toBeUndefined();
  });
});
