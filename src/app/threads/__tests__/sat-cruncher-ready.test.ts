import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SpaceObjectType } from '@app/engine/ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SatCruncherThreadManager } from '../sat-cruncher-thread-manager';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Priv = any;

const posData = (...triples: number[][]) => Float32Array.from(triples.flat());

describe('SatCruncherThreadManager buffer and readiness helpers', () => {
  let mgr: Priv;
  let dots: { updateCruncherBuffers: ReturnType<typeof vi.fn>; updateSizeBuffer: ReturnType<typeof vi.fn>; starIndex1?: number; starIndex2?: number };
  let catalog: { sensorMarkerArray?: number[]; numObjects: number; objectCache: unknown[]; buildOrbitDensityMatrix_: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    setupStandardEnvironment();
    dots = { updateCruncherBuffers: vi.fn(), updateSizeBuffer: vi.fn() };
    catalog = { numObjects: 100, objectCache: [], buildOrbitDensityMatrix_: vi.fn() };
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    mgr = new SatCruncherThreadManager([]);
    settingsManager.maxFieldOfViewMarkers = 10;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('updateCruncherBuffers_', () => {
    it('forwards the message to the dots manager and derives dotsOnScreen from the object count', () => {
      const msg = { satPos: new Float32Array(3) };

      mgr.updateCruncherBuffers_(msg);

      expect(dots.updateCruncherBuffers).toHaveBeenCalledWith(msg);
      expect(settingsManager.dotsOnScreen).toBe(90);
    });

    it('stores a non-empty sensorMarkerArray and uses its last entry when higher than the object-count limit', () => {
      mgr.updateCruncherBuffers_({ sensorMarkerArray: [5, 120] });

      expect(catalog.sensorMarkerArray).toEqual([5, 120]);
      expect(settingsManager.dotsOnScreen).toBe(120);
    });

    it('keeps the previous markers when the message carries an empty array', () => {
      catalog.sensorMarkerArray = [7, 95];

      mgr.updateCruncherBuffers_({ sensorMarkerArray: [] });

      expect(catalog.sensorMarkerArray).toEqual([7, 95]);
      expect(settingsManager.dotsOnScreen).toBe(95);
    });

    it('tolerates an undefined message', () => {
      mgr.updateCruncherBuffers_(undefined);

      expect(settingsManager.dotsOnScreen).toBe(90);
    });
  });

  describe('isPositionDataAllZeros_', () => {
    const check = (data: Float32Array) => (SatCruncherThreadManager as Priv).isPositionDataAllZeros_(data);

    it('treats an empty array as all zeros', () => {
      expect(check(new Float32Array(0))).toBe(true);
    });

    it('is true for a zero-filled array', () => {
      expect(check(new Float32Array(30))).toBe(true);
    });

    it.each([
      ['x', [1, 0, 0]],
      ['y', [0, 1, 0]],
      ['z', [0, 0, 1]],
    ])('is false when a sampled position has a non-zero %s', (_axis, triple) => {
      expect(check(posData(triple))).toBe(false);
    });

    it('samples evenly spaced positions across a large array', () => {
      const big = new Float32Array(3 * 100);

      big[3 * 50] = 5;

      expect(check(big)).toBe(false);
    });

    it('can miss a non-zero entry between samples (documented sampling)', () => {
      const big = new Float32Array(3 * 100);

      big[3 * 5 + 1] = 5;

      expect(check(big)).toBe(true);
    });
  });

  describe('onCruncherReady_', () => {
    it('marks the cruncher ready, builds the density matrix and emits onCruncherReady', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      settingsManager.cruncherReady = false;
      mgr.onCruncherReady_();

      expect(catalog.buildOrbitDensityMatrix_).toHaveBeenCalledTimes(1);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.onCruncherReady);
      expect(settingsManager.cruncherReady).toBe(true);
      expect(mgr.isReady).toBe(true);
      expect(dots.updateSizeBuffer).not.toHaveBeenCalled();
    });

    it('records the smallest and largest star ids and refreshes the size buffer', () => {
      vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
      catalog.objectCache = [
        { type: SpaceObjectType.STAR, id: 30 },
        { type: SpaceObjectType.PAYLOAD, id: 1 },
        null,
        { type: SpaceObjectType.STAR, id: 12 },
        { type: SpaceObjectType.STAR, id: 20 },
      ];

      mgr.onCruncherReady_();

      expect(dots.starIndex1).toBe(12);
      expect(dots.starIndex2).toBe(30);
      expect(dots.updateSizeBuffer).toHaveBeenCalledTimes(1);
    });
  });
});
