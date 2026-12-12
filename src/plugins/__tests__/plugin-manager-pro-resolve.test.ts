// biome-ignore-all lint/style/noExcessiveClassesPerFile: inline test double classes stand in for plugin modules
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { PluginDescriptor } from '@app/plugins/plugin-descriptor';
import { PluginManager } from '@app/plugins/plugins';
import { vi } from 'vitest';

type Resolved = { mod: Record<string, unknown>; usedPro: boolean } | null;
const PM = PluginManager as unknown as { resolveModule_(descriptor: PluginDescriptor): Promise<Resolved> };

const makeDescriptor = (overrides: Partial<PluginDescriptor> = {}): PluginDescriptor => ({
  configKey: 'Demo',
  defaultConfig: { enabled: true },
  ...overrides,
});

describe('PluginManager.resolveModule_ in a Pro build', () => {
  const g = globalThis as unknown as { __IS_PRO__: boolean };
  let original: boolean;

  beforeEach(() => {
    original = g.__IS_PRO__;
    g.__IS_PRO__ = true;
  });

  afterEach(() => {
    g.__IS_PRO__ = original;
    vi.restoreAllMocks();
  });

  it('prefers the Pro module and never loads the OSS one', async () => {
    const proMod = { Pro: class {} };
    const ossImport = vi.fn(() => Promise.resolve({}));
    const resolved = await PM.resolveModule_(makeDescriptor({ proImport: () => Promise.resolve(proMod), ossImport }));

    expect(resolved).toEqual({ mod: proMod, usedPro: true });
    expect(ossImport).not.toHaveBeenCalled();
  });

  it('warns and falls back to the OSS module when the Pro import fails', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const ossMod = { Oss: class {} };
    const resolved = await PM.resolveModule_(makeDescriptor({ proImport: () => Promise.reject(new Error('chunk 404')), ossImport: () => Promise.resolve(ossMod) }));

    expect(resolved).toEqual({ mod: ossMod, usedPro: false });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('Demo');
    expect(warn.mock.calls[0][0]).toContain('chunk 404');
  });

  it('warns and returns null when a Pro-only plugin fails to load', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const resolved = await PM.resolveModule_(makeDescriptor({ proImport: () => Promise.reject(new Error('offline')) }));

    expect(resolved).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('offline');
  });

  it('uses the OSS module directly when the descriptor has no Pro import', async () => {
    const ossMod = { Oss: class {} };
    const resolved = await PM.resolveModule_(makeDescriptor({ ossImport: () => Promise.resolve(ossMod) }));

    expect(resolved).toEqual({ mod: ossMod, usedPro: false });
  });
});
