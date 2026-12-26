import type { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { expect, test } from '@test/e2e/coverage';
import { expectCleanBoot, waitForAppReady } from '@test/e2e/keeptrack-fixtures';

type AppWindow = { keepTrack: { api: { getRenderer(): WebGLRenderer } } };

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
      expect(result.rows?.length).toBe(23);
      expect(result.rows?.filter((row) => !row.isOk)).toEqual([]);
      expectCleanBoot(page);
    });
  }

  test('is not loaded by default', async ({ page }) => {
    await waitForAppReady(page);

    expect(await page.evaluate(() => (window as unknown as AppWindow).keepTrack.api.getRenderer().threeHost)).toBeNull();
    expect(await page.evaluate(() => (globalThis as unknown as { __THREE__?: string }).__THREE__)).toBeUndefined();
  });
});
