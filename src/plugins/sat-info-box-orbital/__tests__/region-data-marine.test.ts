import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const load = async () => import('@app/plugins/sat-info-box-orbital/region-data');

const feature = {
  type: 'Feature',
  properties: { name: 'Test Sea' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ],
  },
};

describe('loadMarineIndex', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads and caches the marine index, exposing it synchronously', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ features: [feature] }) }));

    vi.stubGlobal('fetch', fetchMock);
    const mod = await load();

    expect(mod.getMarineIndex()).toBeNull();
    const index = await mod.loadMarineIndex();

    expect(index).not.toBeNull();
    expect(mod.getMarineIndex()).toBe(index);
    expect(await mod.loadMarineIndex()).toBe(index);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as string[])[0]).toContain('data/marine-regions-simplified.geojson');
  });

  it('resolves null for a non-ok response and does not retry', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false }));

    vi.stubGlobal('fetch', fetchMock);
    const mod = await load();

    expect(await mod.loadMarineIndex()).toBeNull();
    expect(await mod.loadMarineIndex()).toBeNull();
    expect(mod.getMarineIndex()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('resolves null when the fetch rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      })
    );
    const mod = await load();

    expect(await mod.loadMarineIndex()).toBeNull();
    expect(mod.getMarineIndex()).toBeNull();
  });
});
