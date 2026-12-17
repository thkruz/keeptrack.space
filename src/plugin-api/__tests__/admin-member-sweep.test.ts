import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Admin-member sweep: every class and view the public entry and the supported subpaths export is scanned, through the
 * signature snapshot, for members named like clear, reset, restore, destroy, dispose, removeAll or setAll. Each one that
 * exists must be listed here with the reason it is safe (an instance the caller owns, or the caller's own data). A new one
 * fails this test, so it gets a decision before it ships. Entries marked NOT scoped are known gaps, not approvals.
 */
const ADMIN_NAME = /^(clear|reset|restore|destroy|dispose|removeAll|setAll|unregisterAll|wipe|purge|flush)/u;

const ALLOWED: Record<string, string> = {
  'AccountSyncProvider.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'CameraModeOverrides.clearColor': "Data field: the clear colour of the plugin's own camera mode.",
  'CameraRegistration.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ChipList.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'ChipList.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ColorPick.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ColorScheme.resetObjectTypeFlags': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'Disposable.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'DisposableStore.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'EclipseSample.clearance': 'Data field: a number on an eclipse sample, not a command.',
  'EngineEventMap.resetSensor': 'Event name in the event map, not a command; raising it is checked by the event gate.',
  'FrameProfiler.reset': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'GroupedPicker.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'IScenarioCapable.restoreScenario': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
  'KeepTrackPlugin.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'LineService.clear': "NOT scoped: removes every drawn line, including other plugins' lines. Kept for the draw-lines and planets-menu features; narrowing it is open work.",
  'MainViewCapture.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'MainViewCapture.restoreCanvasSize': 'Restores the canvas size this capture itself changed.',
  'MissilesCapability.restoreMissiles': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
  'OrbitPreview.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'OrbitService.clearInViewOrbit': 'NOT scoped: clears the host selection orbits, which no plugin owns. Open work: a plugin-owned handle.',
  'OrbitService.clearInViewOrbitColors': 'NOT scoped: clears the host selection orbits, which no plugin owns. Open work: a plugin-owned handle.',
  'OrbitService.clearSelectOrbit': 'NOT scoped: clears the host selection orbits, which no plugin owns. Open work: a plugin-owned handle.',
  'PluginEventMap.resetSensor': 'Event name in the event map, not a command; raising it is checked by the event gate.',
  'PluginScope.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'PluginStorage.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'PluginWorker.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ScenarioStateCapability.restore': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
  'TopMenuPlugin.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'WatchlistDelegate.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'WatchlistDelegate.restore': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'WorkspaceCapability.restoreWorkspace': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
};

const SNAPSHOT = resolve(__dirname, 'api-signatures.snapshot.txt');

const adminMembers = (): string[] => {
  const found = new Set<string>();

  for (const line of readFileSync(SNAPSHOT, 'utf8').split('\n')) {
    const m = /^\S+ ([A-Z]\w*)\.(\w+) ::/u.exec(line);

    if (m && ADMIN_NAME.test(m[2])) {
      found.add(`${m[1]}.${m[2]}`);
    }
  }

  return [...found].sort();
};

describe('admin members on public classes and views', () => {
  it('lists every clear/reset/restore/destroy/dispose-style member and justifies it', () => {
    const unlisted = adminMembers().filter((k) => !(k in ALLOWED));

    expect(unlisted).toEqual([]);
  });

  it('keeps no allow-list entry for a member that no longer exists', () => {
    const present = new Set(adminMembers());

    expect(Object.keys(ALLOWED).filter((k) => !present.has(k))).toEqual([]);
  });

  it('gives every entry a reason', () => {
    expect(Object.entries(ALLOWED).filter(([, why]) => why.trim().length < 20)).toEqual([]);
  });

  it('would catch a planted member (the scan is not vacuous)', () => {
    expect(adminMembers().length).toBeGreaterThan(20);
    expect(ADMIN_NAME.test('removeAllShortcuts')).toBe(true);
    expect(ADMIN_NAME.test('selectSat')).toBe(false);
  });
});
