/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import { CatalogValueCache } from '@app/engine/rendering/color-schemes/catalog-value-cache';
import { RcsColorScheme } from '@app/engine/rendering/color-schemes/rcs-color-scheme';
import { VisualMagnitudeColorScheme } from '@app/engine/rendering/color-schemes/visual-magnitude-color-scheme';
import { Satellite } from '@ootk/src/main';
import { ColorSchemeTestUtils } from '@test/engine/rendering/color-schemes/__helpers__/color-scheme-test-utils';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** 40 satellites spread over 4 decades of RCS; the even ones have no catalog vmag so the std-mag estimator runs. */
const makeSats = (): Satellite[] =>
  Array.from({ length: 40 }, (_, i) => {
    const sat = ColorSchemeTestUtils.createMockSatellite({ id: i, name: `OBJ ${i}`, rcs: 0.001 * 10 ** (i / 10), vmag: 2 + i / 5 });

    if (i % 2 === 0) {
      (sat as any).vmag = null;
    }

    return sat;
  });

/**
 * Counts reads of `field` on every satellite. Both estimators read their field first
 * (estimateRcs reads `rcs`, the magnitude scheme reads `vmag`), so the count is the
 * number of per-object estimates. The scheme modules are loaded by the test setup
 * before a vi.mock here could replace the estimator imports, hence a getter.
 */
const countReads = (sats: Satellite[], field: 'rcs' | 'vmag') => {
  const counter = { reads: 0 };

  for (const sat of sats) {
    let value = (sat as any)[field];

    Object.defineProperty(sat, field, {
      configurable: true,
      get: () => {
        counter.reads++;

        return value;
      },
      set: (v) => {
        value = v;
      },
    });
  }

  return counter;
};

interface FakeCatalog {
  objectCache: Satellite[];
  numSatellites: number;
  getSats: ReturnType<typeof vi.fn>;
}

const makeCatalog = (sats: Satellite[]): FakeCatalog => {
  const catalog: FakeCatalog = {
    objectCache: sats,
    numSatellites: sats.length,
    getSats: vi.fn(() => catalog.objectCache.slice(0, catalog.numSatellites)),
  };

  return catalog;
};

const colorsOf = (scheme: { update: (o: Satellite) => { color: unknown } }, sats: Satellite[]) => sats.map((s) => scheme.update(s).color);

describe.each([
  ['RcsColorScheme', () => new RcsColorScheme(), 'rcs'],
  ['VisualMagnitudeColorScheme', () => new VisualMagnitudeColorScheme(), 'vmag'],
] as const)('%s catalog cache', (_name, create, field) => {
  let catalog: FakeCatalog;
  let sats: Satellite[];
  let scheme: RcsColorScheme | VisualMagnitudeColorScheme;

  beforeEach(() => {
    sats = makeSats();
    catalog = makeCatalog(sats);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as any);
    scheme = create();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scans the catalog once across many recolor windows', () => {
    const counter = countReads(sats, field);

    scheme.calculateParams();
    const readsAfterFirstScan = counter.reads;

    expect(readsAfterFirstScan).toBeGreaterThanOrEqual(sats.length);

    for (let frame = 0; frame < 600; frame++) {
      scheme.calculateParams();
      colorsOf(scheme, sats.slice(frame % 40, (frame % 40) + 5));
    }

    expect(catalog.getSats).toHaveBeenCalledTimes(1);
    expect(counter.reads).toBe(readsAfterFirstScan);
  });

  it('gives the same colours as an uncached scheme', () => {
    scheme.calculateParams();
    const cached = colorsOf(scheme, sats);
    const fresh = create();

    fresh.calculateParams();
    fresh.invalidateCache();

    expect(cached).toEqual(colorsOf(fresh, sats));
  });

  it('rescans after invalidateCache (scheme reselect)', () => {
    scheme.calculateParams();
    scheme.calculateParams();
    scheme.invalidateCache();
    scheme.calculateParams();

    expect(catalog.getSats).toHaveBeenCalledTimes(2);
  });

  it('rescans when the catalog swaps its object array or satellite count', () => {
    scheme.calculateParams();
    catalog.objectCache = makeSats();
    scheme.calculateParams();
    catalog.numSatellites = 30;
    scheme.calculateParams();
    scheme.calculateParams();

    expect(catalog.getSats).toHaveBeenCalledTimes(3);
  });

  it('recomputes an object replaced at the same id without a full rescan', () => {
    scheme.calculateParams();
    const before = scheme.update(sats[39]).color;
    const replacement = ColorSchemeTestUtils.createMockSatellite({ id: 39, name: 'OBJ 39', rcs: 0.0001, vmag: 15 });

    catalog.objectCache[39] = replacement;

    expect(scheme.update(replacement).color).not.toBe(before);
    expect(catalog.getSats).toHaveBeenCalledTimes(1);
  });

  it('keeps the old colour after an in-place edit until the cache is invalidated, then recolours', () => {
    scheme.calculateParams();
    const target = sats[20];
    const before = scheme.update(target).color;

    (target as any)[field] = field === 'rcs' ? 1000 : -5;
    (target as any).name = 'ISS (ZARYA)';
    scheme.calculateParams();
    // Event-driven: no per-frame field check, so the cached value still answers
    expect(scheme.update(target).color).toEqual(before);

    scheme.invalidateCache();
    scheme.calculateParams();
    const recomputed = create();

    recomputed.calculateParams();

    expect(scheme.update(target).color).toEqual(recomputed.update(target).color);
    expect(scheme.update(target).color).not.toEqual(before);
  });

  it('releases the catalog and object references on invalidateCache', () => {
    scheme.calculateParams();
    const cache = (scheme as any).rcsCache_ ?? (scheme as any).magCache_ ?? Object.values(scheme).find((v) => v instanceof CatalogValueCache);

    expect(cache).toBeInstanceOf(CatalogValueCache);
    expect(cache.objectCacheRef_).toBe(catalog.objectCache);

    scheme.invalidateCache();

    expect(cache.objectCacheRef_).toBeNull();
    expect(cache.objects_).toHaveLength(0);
    expect(cache.values_).toHaveLength(0);
    expect(cache.isFresh(catalog)).toBe(false);
  });

  it('does not change colours when simulated time advances (values depend on catalog data only)', () => {
    const timeManager = { simulationTimeObj: new Date(Date.UTC(2026, 0, 1, 2)) };

    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as any);
    scheme.calculateParams();
    const before = colorsOf(scheme, sats);

    timeManager.simulationTimeObj = new Date(timeManager.simulationTimeObj.getTime() + 6 * 3_600_000);
    scheme.invalidateCache();
    scheme.calculateParams();

    expect(colorsOf(scheme, sats)).toEqual(before);
  });
});

describe('ColorSchemeManager scheme cache invalidation', () => {
  let csm: ColorSchemeManager;

  beforeEach(() => {
    setupStandardEnvironment();
    csm = new ColorSchemeManager();
    csm.init(ServiceLocator.getRenderer());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('invalidates the selected scheme on setColorScheme, including a reselect', () => {
    const scheme = csm.colorSchemeInstances.RcsColorScheme;
    const spy = vi.spyOn(scheme, 'invalidateCache');

    csm.setColorScheme(scheme);
    csm.setColorScheme(scheme);

    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('invalidates the scheme being left when another is selected', () => {
    csm.setColorScheme(csm.colorSchemeInstances.RcsColorScheme);
    const leaving = vi.spyOn(csm.colorSchemeInstances.RcsColorScheme, 'invalidateCache');

    csm.setColorScheme(csm.colorSchemeInstances.VisualMagnitudeColorScheme);

    expect(leaving).toHaveBeenCalledTimes(1);
  });

  it('invalidates every scheme on catalogReloaded and notifyObjectsChanged', () => {
    const rcs = vi.spyOn(csm.colorSchemeInstances.RcsColorScheme, 'invalidateCache');
    const vmag = vi.spyOn(csm.colorSchemeInstances.VisualMagnitudeColorScheme, 'invalidateCache');

    EventBus.getInstance().emit(EventBusEvent.catalogReloaded);
    csm.notifyObjectsChanged();

    expect(rcs).toHaveBeenCalledTimes(2);
    expect(vmag).toHaveBeenCalledTimes(2);
  });
});
