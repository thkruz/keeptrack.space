import { settingsManager } from '@app/engine/core/engine-settings';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { activateConfiguredPropagatorBackend } from '@app/engine/utils/sgp4-wasm-loader';
import { Sgp4, Sgp4Wasm, Sgp4XpWasm } from '@ootk/src/main';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('activateConfiguredPropagatorBackend', () => {
  let useWasm: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  const original = settingsManager.propagatorBackend;

  beforeEach(() => {
    useWasm = vi.spyOn(Sgp4, 'useWasmBackend').mockImplementation(() => undefined);
    warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    settingsManager.propagatorBackend = original;
    vi.restoreAllMocks();
  });

  it('returns false and loads nothing for the default TypeScript backend', async () => {
    const load = vi.spyOn(Sgp4Wasm.prototype, 'load');

    settingsManager.propagatorBackend = 'typescript' as never;

    await expect(activateConfiguredPropagatorBackend()).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(useWasm).not.toHaveBeenCalled();
  });

  it('loads the standard wasm build from the install directory and routes Sgp4 through it', async () => {
    const load = vi.spyOn(Sgp4Wasm.prototype, 'load').mockResolvedValue(undefined as never);

    settingsManager.propagatorBackend = 'sgp4-wasm' as never;

    await expect(activateConfiguredPropagatorBackend()).resolves.toBe(true);
    expect(load).toHaveBeenCalledWith({
      glue: `${settingsManager.installDirectory}wasm/sgp4prop/Sgp4Prop.js`,
      wasm: `${settingsManager.installDirectory}wasm/sgp4prop/Sgp4Prop.wasm`,
    });
    expect(useWasm).toHaveBeenCalledTimes(1);
  });

  it('loads the XP build for sgp4-xp-wasm', async () => {
    const load = vi.spyOn(Sgp4XpWasm.prototype, 'load').mockResolvedValue(undefined as never);

    settingsManager.propagatorBackend = 'sgp4-xp-wasm' as never;

    await expect(activateConfiguredPropagatorBackend()).resolves.toBe(true);
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ glue: expect.stringContaining('Sgp4Prop.xp.js') }));
    expect(useWasm).toHaveBeenCalledTimes(1);
  });

  it('warns once and stays on TypeScript when the artifacts are missing', async () => {
    vi.spyOn(Sgp4Wasm.prototype, 'load').mockRejectedValue(new Error('404 missing'));
    settingsManager.propagatorBackend = 'sgp4-wasm' as never;

    await expect(activateConfiguredPropagatorBackend()).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('404 missing');
    expect(useWasm).not.toHaveBeenCalled();
  });

  it('reports a non-Error rejection by its string value', async () => {
    vi.spyOn(Sgp4Wasm.prototype, 'load').mockRejectedValue('plain failure');
    settingsManager.propagatorBackend = 'sgp4-wasm' as never;

    await expect(activateConfiguredPropagatorBackend()).resolves.toBe(false);
    expect(String(warn.mock.calls[0][0])).toContain('plain failure');
  });
});
