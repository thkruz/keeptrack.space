import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Admin-member sweep: every class and view the public entry and the supported subpaths export is scanned, through the
 * signature snapshot, for members named like clear, reset, restore, destroy, dispose, removeAll or setAll. Each one that
 * exists must be listed here with the reason it is safe (an instance the caller owns, or the caller's own data). A new one
 * fails this test, so it gets a decision before it ships. Entries marked NOT scoped are known gaps, not approvals.
 */
const ADMIN_NAME = /^(clear|reset|restore|destroy|dispose|removeAll|setAll|unregisterAll|wipe|purge|flush|reload|mergeAndReload)/u;

/** Handle fields that change the drawing of a line: on a public handle they must be read-only (the handle has `remove()`). */
const HANDLE_FIELD = /^\S+ (\w*Line|Line)\.(isGarbage|referenceFrame|isCameraAnchored) ::/u;

const ALLOWED: Record<string, string> = {
  'AccountSyncProvider.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'CameraModeDefinition.clearsInViewOrbits':
    "Data field: a declaration on the plugin's own camera mode; the host drops the in-view orbit paths when that mode is entered. It is not a command.",
  'CameraModeOverrides.clearColor': "Data field: the clear colour of the plugin's own camera mode.",
  'CameraRegistration.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'OwnedLines.clear': "Scoped to the caller: removes only the lines this plugin's own set recorded, never another plugin's or the host's.",
  'ChipList.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'ChipList.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ColorPick.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ColorSchemeService.reloadColors': 'Recolours the host buffers for the scheme in force; it drops no state of any plugin.',
  'ColorScheme.resetObjectTypeFlags': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'Disposable.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'DisposableStore.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'EclipseSample.clearance': 'Data field: a number on an eclipse sample, not a command.',
  'EngineEventMap.resetSensor': 'Event name in the event map, not a command; raising it is checked by the event gate.',
  'FrameProfiler.reset': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'GroupedPicker.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'IScenarioCapable.restoreScenario': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
  'KeepTrackPlugin.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'MainViewCapture.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'MainViewCapture.restoreCanvasSize': 'Restores the canvas size this capture itself changed.',
  'MissilesCapability.restoreMissiles': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
  'OrbitPreview.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'PluginEventMap.resetSensor': 'Event name in the event map, not a command; raising it is checked by the event gate.',
  'PluginScope.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'PluginStorage.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'PluginWorker.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'ScenarioStateCapability.restore': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
  'TopMenuPlugin.destroy': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'SceneryFinish.dispose': 'Lifecycle of an instance the plugin created or owns (its own scope, picker, worker, capture or registration), never a shared host object.',
  'SceneryLayer.flush': 'Draws the collected parts now, in their order; it drops nothing.',
  'WatchlistDelegate.clear': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'WatchlistDelegate.restore': "Scoped to the caller: clears or resets the plugin's own list, storage namespace, preview, profiler or colour flags.",
  'WorkspaceCapability.restoreWorkspace': "Restore half of a plugin's own capture/restore pair, called by the host with that plugin's state.",
};

const SNAPSHOT = resolve(__dirname, 'api-signatures.snapshot.txt');

/** A library that knows nothing of the app: a plugin makes every instance itself, so no host object can be cleared. */
const LIBRARY_ENTRY = '@keeptrack/plugin-api/three-fx ';

const adminMembers = (): string[] => {
  const found = new Set<string>();

  for (const line of readFileSync(SNAPSHOT, 'utf8').split('\n')) {
    const m = /^\S+ ([A-Z]\w*)\.(\w+) ::/u.exec(line);

    if (m && !line.startsWith(LIBRARY_ENTRY) && ADMIN_NAME.test(m[2])) {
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

  it('has no writable line-handle field and no global clear or catalog reload on the public surface', () => {
    const lines = readFileSync(SNAPSHOT, 'utf8').split('\n');
    const handleFields = lines.filter((l) => HANDLE_FIELD.test(l) && !/:: readonly /u.test(l) && !/\bReadonly\b/u.test(l));

    expect(handleFields).toEqual([]);
    expect(lines.filter((l) => /\b(LineService\.clear|OrbitService\.clear\w*|CatalogLoader)\b/u.test(l))).toEqual([]);
  });

  it('the handle-field pattern is not vacuous', () => {
    expect(HANDLE_FIELD.test('@keeptrack/plugin-api/rendering Line.isGarbage :: boolean')).toBe(true);
    expect(HANDLE_FIELD.test('@keeptrack/plugin-api/rendering RefToRefLine.referenceFrame :: "TEME"')).toBe(true);
    expect(ADMIN_NAME.test('reloadCatalog')).toBe(true);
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
