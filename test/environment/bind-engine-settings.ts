import type { EngineSettings } from '@app/engine/core/engine-settings';

/**
 * After `vi.resetModules()` the engine settings holder is a fresh, unbound module. Call this after the reset
 * (before importing engine code that reads settings) to point it at the test's global settings object.
 */
export const bindFreshEngineSettings = async (): Promise<void> => {
  const holder = await import('@app/engine/core/engine-settings');

  holder.bindEngineSettings(globalThis.settingsManager as unknown as EngineSettings);
};
