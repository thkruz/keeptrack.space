import { ServiceLocator } from '@app/engine/core/service-locator';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyColorScheme, hideTransparentObjects, refreshColors, registerColorScheme, setColorThemeEntry, setGroupColoring, setObjectTypeFlag } from '../color-scheme-commands';

describe('color scheme commands', () => {
  let csm: ReturnType<typeof ServiceLocator.getColorSchemeManager>;

  beforeEach(() => {
    setupStandardEnvironment();
    csm = ServiceLocator.getColorSchemeManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registerColorScheme adds the scheme and its Disposable removes it', () => {
    const scheme = { id: 'TestScheme', colorTheme: {} } as never;
    const d = registerColorScheme('TestScheme', scheme);

    expect((csm.colorSchemeInstances as Record<string, unknown>).TestScheme).toBe(scheme);
    d.dispose();
    expect((csm.colorSchemeInstances as Record<string, unknown>).TestScheme).toBeUndefined();
  });

  it('registerColorScheme refuses to replace another scheme under the same id', () => {
    const first = Object.keys(csm.colorSchemeInstances)[0];

    expect(() => registerColorScheme(first, { id: first } as never)).toThrow(RangeError);
  });

  it('applyColorScheme looks a scheme up by id, sets group colouring and forces the recolour', () => {
    const spy = vi.spyOn(csm, 'setColorScheme').mockImplementation(() => undefined);
    const id = Object.keys(csm.colorSchemeInstances)[0];

    applyColorScheme(id, { useGroup: true });
    expect(csm.isUseGroupColorScheme).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith((csm.colorSchemeInstances as Record<string, unknown>)[id], true);
    expect(() => applyColorScheme('NoSuchScheme')).toThrow(RangeError);
  });

  it('setGroupColoring sets the flag and recalculates once', () => {
    const spy = vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);

    setGroupColoring(true);
    expect(csm.isUseGroupColorScheme).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    setGroupColoring(false, { recalculate: false });
    expect(csm.isUseGroupColorScheme).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('setColorThemeEntry validates the colour and writes a copy', () => {
    const theme: Record<string, unknown> = {};
    const color = [0.1, 0.2, 0.3, 1] as const;

    setColorThemeEntry('payload', color, { scheme: { colorTheme: theme } });
    expect(theme.payload).toEqual([0.1, 0.2, 0.3, 1]);
    expect(theme.payload).not.toBe(color);
    expect(() => setColorThemeEntry('payload', [2, 0, 0, 1], { scheme: { colorTheme: theme } })).toThrow(RangeError);
    expect(() => setColorThemeEntry('', [0, 0, 0, 1], { scheme: { colorTheme: theme } })).toThrow(RangeError);
  });

  it('setObjectTypeFlag accepts only known flags and booleans', () => {
    setObjectTypeFlag('sensor', false);
    expect(csm.objectTypeFlags.sensor).toBe(false);
    expect(() => setObjectTypeFlag('noSuchFlag', true)).toThrow(RangeError);
    expect(() => setObjectTypeFlag('sensor', 'yes' as never)).toThrow(TypeError);
  });

  it('refreshColors forwards the force flag', () => {
    const spy = vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);

    refreshColors(true);
    expect(spy).toHaveBeenCalledWith(true);
  });

  it('hideTransparentObjects stashes the transparent colour and the Disposable restores it', () => {
    const orbitManager = ServiceLocator.getOrbitManager();
    const before = [...settingsManager.colors.transparent];
    const d = hideTransparentObjects();

    expect(orbitManager.tempTransColor).toEqual(before);
    expect([...settingsManager.colors.transparent]).toEqual([0, 0, 0, 0]);
    d.dispose();
    expect([...settingsManager.colors.transparent]).toEqual(before);
  });
});
