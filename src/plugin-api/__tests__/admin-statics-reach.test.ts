import { FeatureProviders, FocusTarget, KeyboardShortcutRegistry } from '@keeptrack/plugin-api';
import * as internal from '@keeptrack/plugin-api/internal';

describe('administrative statics are not on the public entry', () => {
  it('KeyboardShortcutRegistry has no clear or unregisterPlugin; the real class is on /internal', () => {
    const view = KeyboardShortcutRegistry as unknown as Record<string, unknown>;

    expect(view.clear).toBeUndefined();
    expect(view.unregisterPlugin).toBeUndefined();
    expect(typeof view.register).toBe('function');
    expect(typeof internal.KeyboardShortcutRegistry.clear).toBe('function');
    expect(Object.isFrozen(KeyboardShortcutRegistry)).toBe(true);
  });

  it('FeatureProviders has no clear, snapshot, release or restore, and refuses a null provider', () => {
    const view = FeatureProviders as unknown as Record<string, unknown>;

    for (const name of ['clear', 'snapshot', 'release', 'restore']) {
      expect(view[name]).toBeUndefined();
      expect(typeof (internal.FeatureProviders as unknown as Record<string, unknown>)[name]).toBe('function');
    }
    expect(() => FeatureProviders.setNightToggle(null as never)).toThrow(TypeError);
    expect(Object.isFrozen(FeatureProviders)).toBe(true);
  });

  it('FocusTarget exposes reads and requests, not reset, setSelectionHandler or setPrimaryId', () => {
    const view = FocusTarget.getInstance() as unknown as Record<string, unknown>;

    for (const name of ['reset', 'setSelectionHandler', 'setPrimaryId']) {
      expect(view[name]).toBeUndefined();
    }
    expect(typeof view.requestSelect).toBe('function');
    expect(view.primaryId).toBe(internal.FocusTarget.getInstance().primaryId);
    expect(typeof internal.FocusTarget.getInstance().setPrimaryId).toBe('function');
  });
});
