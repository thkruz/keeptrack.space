import { expect, test } from '@test/e2e/coverage';
import { waitForAppReady } from '@test/e2e/keeptrack-fixtures';

/*
 * Perf gate for plan 04 (flag decal). Local-only: it measures this machine's GPU. The default
 * all-satellites scene with the ISS selected and the camera in close, so the mesh pass runs every
 * frame. Samples requestAnimationFrame deltas for 12 s with the decal off and 12 s with it on, and
 * asserts the p50 increase stays within the plan's 0.2 ms (p99 within 2.0 ms).
 *
 * The two states alternate every 150 ms and all frames of a state are pooled. Other programs on the
 * computer move the frame time by more than the limit within a second, so longer blocks measured
 * them instead of the decal.
 *
 * vsync and the frame-rate limit are disabled so rAF deltas track the real frame cost instead of
 * snapping to 16.7 ms. The mesh draw's own CPU time has the same 0.2 ms limit, and a second, amplified
 * pass (the mesh drawn AMPLIFY times per frame) makes the per-draw GPU difference visible above
 * frame noise; it is reported, not gated. Run it against a build
 * without the decal to compare the off path with the pre-feature baseline (the settings writes
 * below are harmless there).
 */

type PerfWindow = {
  settingsManager: { isDrawFlagDecals: boolean };
  keepTrack: {
    api: {
      getCatalogManager(): { objectCache: unknown[]; sccNum2Id(s: string): number | null };
      getPluginByName(n: string): { selectSat(id: number): void };
      getMainCamera(): { state: { camDistBuffer: number } };
      getTimeManager(): { changePropRate(n: number): void };
      getMeshManager(): {
        drawWithThree(...a: unknown[]): boolean;
        currentMeshObject: { model?: { name: string; geometry?: unknown }; flag?: { enabled: boolean } };
        flagAtlasState_?: string;
      };
    };
  };
};

const BLOCK_MS = 150;
/** Even, so that both states get the same number of blocks. */
const BLOCKS = 160;
/** Frames after a switch that belong to neither state: some are still queued on the GPU. */
const SETTLE_FRAMES = 5;
/** Per state. With about 850 frames on a busy GPU, chance alone moved the p50 by 0.3 ms. */
const MIN_FRAMES = 1_500;
const AMPLIFY = 50;
const AMPLIFIED_SAMPLE_MS = 5_000;

// Preserve the runner's browser executable when overriding the GPU flags.
test.use({
  launchOptions: async ({ launchOptions }, use) => {
    await use({ ...launchOptions, args: ['--enable-webgl', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
  },
});

const percentile = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

const ascending = (values: number[]): number[] => values.sort((a, b) => a - b);

test.describe('Plan 04 perf gate @local @perf', () => {
  test.setTimeout(150_000);

  test('flag decal stays within the frame budget @local @perf', async ({ page }) => {
    await waitForAppReady(page, { settings: { noCatalogOnLoad: false, isDisableLoginGate: true, isFocusOnSatelliteWhenSelected: true, isFlagDecalsFeatureEnabled: true } });
    await page.waitForFunction(() => (window as unknown as PerfWindow).keepTrack.api.getCatalogManager().objectCache.length > 1000, undefined, {
      timeout: 40_000,
    });

    await page.evaluate(() => {
      const w = window as unknown as PerfWindow;
      const id = w.keepTrack.api.getCatalogManager().sccNum2Id('25544');

      w.settingsManager.isDrawFlagDecals = false;
      if (id !== null) {
        w.keepTrack.api.getPluginByName('SelectSatManager').selectSat(id);
      }
      w.keepTrack.api.getTimeManager().changePropRate(1);
    });
    await page.waitForTimeout(3_000);
    await page.evaluate(() => {
      (window as unknown as PerfWindow).keepTrack.api.getMainCamera().state.camDistBuffer = 0.2;
    });
    await page.waitForFunction(() => Boolean((window as unknown as PerfWindow).keepTrack.api.getMeshManager().currentMeshObject.model?.geometry), undefined, {
      timeout: 30_000,
    });
    await page.waitForTimeout(2_000);

    // Time the mesh draw (CPU side) while sampling.
    await page.evaluate(() => {
      const mm = (window as unknown as PerfWindow).keepTrack.api.getMeshManager();
      const stats = { ms: 0, calls: 0, repeat: 1 };
      const draw = mm.drawWithThree.bind(mm);

      (window as unknown as { meshStats: typeof stats }).meshStats = stats;
      mm.drawWithThree = (...a: unknown[]) => {
        const t0 = performance.now();

        let isDrawn = false;

        for (let i = 0; i < stats.repeat; i++) {
          isDrawn = draw(...a);
        }
        stats.ms += performance.now() - t0;
        stats.calls++;

        return isDrawn;
      };
    });

    const sample = (ms: number) =>
      page.evaluate(
        (duration) =>
          new Promise<number[]>((resolve) => {
            const deltas: number[] = [];
            let last = performance.now();
            const end = last + duration;
            const tick = (now: number): void => {
              deltas.push(now - last);
              last = now;
              if (now < end) {
                requestAnimationFrame(tick);
              } else {
                resolve(deltas);
              }
            };

            requestAnimationFrame(tick);
          }),
        ms
      );
    await page.evaluate(() => {
      (window as unknown as PerfWindow).settingsManager.isDrawFlagDecals = true;
    });
    await page.waitForTimeout(2_000);
    const state = await page.evaluate(() => {
      const mm = (window as unknown as PerfWindow).keepTrack.api.getMeshManager();

      return { model: mm.currentMeshObject.model?.name, flag: mm.currentMeshObject.flag?.enabled ?? null, atlas: mm.flagAtlasState_ ?? null };
    });

    const alternated = await page.evaluate(
      ([blockMs, blocks, settleFrames]) =>
        new Promise<{ frames: number[]; ms: number; calls: number }[]>((resolve) => {
          const w = window as unknown as PerfWindow & { meshStats: { ms: number; calls: number } };
          const states = [0, 1].map(() => ({ frames: [] as number[], ms: 0, calls: 0 }));
          let block = 0;
          let frame = 0;
          let blockStart = performance.now();
          let last = blockStart;
          // off on, on off, ...: a steady drift cancels out.
          const stateOf = (n: number): number => [0, 1, 1, 0][n % 4];

          w.settingsManager.isDrawFlagDecals = false;
          const tick = () => {
            const now = performance.now();
            const state = states[stateOf(block)];

            if (frame === settleFrames) {
              w.meshStats.ms = 0;
              w.meshStats.calls = 0;
            } else if (frame > settleFrames) {
              state.frames.push(now - last);
            }
            frame++;
            last = now;
            if (now - blockStart >= blockMs) {
              if (frame > settleFrames) {
                state.ms += w.meshStats.ms;
                state.calls += w.meshStats.calls;
              }
              block++;
              if (block === blocks) {
                resolve(states);

                return;
              }
              w.settingsManager.isDrawFlagDecals = stateOf(block) === 1;
              frame = 0;
              blockStart = now;
            }
            requestAnimationFrame(tick);
          };

          requestAnimationFrame(tick);
        }),
      [BLOCK_MS, BLOCKS, SETTLE_FRAMES] as const
    );
    const [off, on] = alternated.map((state) => ascending(state.frames));
    const meshCpuMsPerDraw = alternated.map((state) => state.ms / state.calls);

    expect(Math.min(off.length, on.length), 'too few frames to compare: the computer is too busy, so close other programs that use the GPU').toBeGreaterThanOrEqual(MIN_FRAMES);

    // Amplified pass: same order (off, then on), mesh drawn AMPLIFY times per frame.
    const setAmplified = (on: boolean, repeat: number) =>
      page.evaluate(
        ([flag, r]) => {
          const w = window as unknown as PerfWindow & { meshStats: { repeat: number } };

          w.settingsManager.isDrawFlagDecals = flag as boolean;
          w.meshStats.repeat = r as number;
        },
        [on, repeat] as const
      );

    await setAmplified(false, AMPLIFY);
    await page.waitForTimeout(1_000);
    const ampOff = ascending(await sample(AMPLIFIED_SAMPLE_MS));

    await setAmplified(true, AMPLIFY);
    await page.waitForTimeout(1_000);
    const ampOn = ascending(await sample(AMPLIFIED_SAMPLE_MS));

    await setAmplified(true, 1);

    const result = {
      p50Increase: percentile(on, 50) - percentile(off, 50),
      p99Increase: percentile(on, 99) - percentile(off, 99),
      offP50: percentile(off, 50),
      offP99: percentile(off, 99),
      onP50: percentile(on, 50),
      onP99: percentile(on, 99),
      frames: [off.length, on.length],
      meshCpuMsPerDraw,
      amplified: { repeat: AMPLIFY, offP50: percentile(ampOff, 50), onP50: percentile(ampOn, 50), frames: [ampOff.length, ampOn.length] },
      ...state,
    };

    test.info().annotations.push({ type: 'perf', description: JSON.stringify(result) });
    console.log(`PERF ${JSON.stringify(result)}`);

    // Browser timers step in 0.1 ms, so allow for rounding: 0.2 can read as 0.2000000000007.
    expect(result.p50Increase).toBeLessThanOrEqual(0.2 + 1e-6);
    // The frame waits for the GPU, which hides extra CPU time (0.4 ms a draw did not move the p50), so hold that to the same limit.
    expect(result.meshCpuMsPerDraw[1] - result.meshCpuMsPerDraw[0]).toBeLessThanOrEqual(0.2);
    expect(result.p99Increase).toBeLessThanOrEqual(2.0 + 1e-6);
  });
});
