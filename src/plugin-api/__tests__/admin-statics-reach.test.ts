import { FeatureProviders as HostFeatureProviders } from '@app/engine/core/feature-providers';
import { FocusTarget as HostFocusTarget } from '@app/engine/core/focus-target';
import { KeyboardShortcutRegistry as HostKeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { FeatureProviders, FocusTarget, KeyboardShortcutRegistry } from '@keeptrack/plugin-api';
import * as internal from '@keeptrack/plugin-api/internal';

describe('administrative statics are not on the public entry', () => {
  it('KeyboardShortcutRegistry has no clear or unregisterPlugin; the app class has them', () => {
    const view = KeyboardShortcutRegistry as unknown as Record<string, unknown>;

    expect(view.clear).toBeUndefined();
    expect(view.unregisterPlugin).toBeUndefined();
    expect(typeof view.register).toBe('function');
    expect(typeof HostKeyboardShortcutRegistry.clear).toBe('function');
    expect('KeyboardShortcutRegistry' in internal).toBe(false);
    expect(Object.isFrozen(KeyboardShortcutRegistry)).toBe(true);
  });

  it('FeatureProviders has no clear, snapshot, release or restore, and refuses a null provider', () => {
    const view = FeatureProviders as unknown as Record<string, unknown>;

    for (const name of ['clear', 'snapshot', 'release', 'restore']) {
      expect(view[name]).toBeUndefined();
      expect(typeof (HostFeatureProviders as unknown as Record<string, unknown>)[name]).toBe('function');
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
    expect(view.primaryId).toBe(HostFocusTarget.getInstance().primaryId);
    expect(typeof HostFocusTarget.getInstance().setPrimaryId).toBe('function');
  });
});

describe('admin members of host singletons and registries are on /internal only', () => {
  const absent = (obj: unknown, names: string[]): void => {
    for (const name of names) {
      expect((obj as Record<string, unknown>)[name], name).toBeUndefined();
    }
  };

  it('SimulationCleaners, ShortcutOverrides, NotificationHistoryStore: no clear, reset or write', async () => {
    const api = await import('@keeptrack/plugin-api');

    absent(api.SimulationCleaners, ['reset', 'unregister', 'clearAll']);
    absent(api.ShortcutOverrides, ['set', 'reset', 'resetAll']);
    absent(api.NotificationHistoryStore, ['clear', 'resetForTests', 'markAllRead']);
    expect(typeof api.SimulationCleaners.register).toBe('function');
    expect(typeof api.ShortcutOverrides.getAll).toBe('function');
    expect(typeof api.NotificationHistoryStore.getEntries).toBe('function');
    for (const name of ['clearAll', 'reset', 'unregister']) {
      expect(typeof (internal.SimulationCleaners as unknown as Record<string, unknown>)[name]).toBe('function');
    }
    expect(typeof (internal.ShortcutOverrides as unknown as Record<string, unknown>).resetAll).toBe('function');
    expect(typeof (internal.NotificationHistoryStore as unknown as Record<string, unknown>).clear).toBe('function');
  });

  it('Tooltips and SatSelection give frozen views without reset, install, init or writable selection fields', async () => {
    const api = await import('@keeptrack/plugin-api');
    const tips = api.Tooltips.getInstance();
    const sel = api.SatSelection.getInstance();

    absent(api.Tooltips, ['reset']);
    absent(api.SatSelection, ['reset']);
    absent(tips, ['install', 'initTooltips']);
    absent(sel, ['init']);
    expect(Object.isFrozen(tips)).toBe(true);
    expect(Object.isFrozen(sel)).toBe(true);
    expect(() => {
      (sel as unknown as Record<string, unknown>).selectedSat = 5;
    }).toThrow();
    expect(() => sel.select(Number.NaN)).toThrow(TypeError);
    expect(() => sel.setSecondary(-5)).toThrow(TypeError);
    expect(typeof (internal.SatSelection as unknown as Record<string, unknown>).reset).toBe('function');
  });

  it('catalog singletons keep reads and commands, not attach, clear, load, persist, setEntries or reset', async () => {
    const cat = await import('@keeptrack/plugin-api/catalog');
    const store = await import('@keeptrack/plugin-api/storage');
    const watch = cat.WatchlistStore.getInstance();

    absent(cat.WatchlistStore, ['reset']);
    absent(watch, ['attach', 'clear', 'load', 'persist', 'setEntries', 'emitAdded', 'emitRemoved']);
    absent(cat.ScenarioWindow, ['reset']);
    absent(cat.ScenarioWindow.getInstance(), ['attach']);
    absent(cat.AnalystSlotReservations, ['clear']);
    absent(cat.DeepSpaceDesignators, ['reset']);
    absent(store.PersistenceManager, ['resetInstance']);
    absent(store.PersistenceManager.getInstance(), ['clear', 'attachAccountSyncProvider', 'detachAccountSyncProvider', 'initialize']);
    expect(typeof watch.has).toBe('function');
    expect(typeof store.PersistenceManager.getInstance().getItem).toBe('function');
    expect(Object.isFrozen(watch)).toBe(true);
    expect(typeof (internal.WatchlistStore as unknown as Record<string, unknown>).reset).toBe('function');
  });
});
