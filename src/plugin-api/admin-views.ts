/**
 * Public views of three host classes. Each exposes what plugins read or call and leaves out the operations that
 * reset or rewrite host state (clearing the shortcut table, restoring provider slots, replacing the selection
 * handler). The real classes are on `@keeptrack/plugin-api/internal`.
 */
import { FeatureProviders as HostFeatureProviders } from '@app/engine/core/feature-providers';
import { FocusTarget as HostFocusTarget } from '@app/engine/core/focus-target';
import { KeyboardShortcutRegistry as HostKeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';

type Registry = typeof HostKeyboardShortcutRegistry;

/** Keyboard shortcuts across plugins: registration, lookup, conflicts and formatting. */
export const KeyboardShortcutRegistry: Pick<
  Registry,
  | 'register'
  | 'registerInfo'
  | 'shortcutsConflict'
  | 'resolveModifiers'
  | 'getAll'
  | 'getEffective'
  | 'findOwner'
  | 'getAllForDisplay'
  | 'getForPlugin'
  | 'getConflicts'
  | 'formatShortcutKeys'
  | 'formatShortcut'
> = Object.freeze({
  register: (...a: Parameters<Registry['register']>) => HostKeyboardShortcutRegistry.register(...a),
  registerInfo: (...a: Parameters<Registry['registerInfo']>) => HostKeyboardShortcutRegistry.registerInfo(...a),
  shortcutsConflict: (...a: Parameters<Registry['shortcutsConflict']>) => HostKeyboardShortcutRegistry.shortcutsConflict(...a),
  resolveModifiers: (...a: Parameters<Registry['resolveModifiers']>) => HostKeyboardShortcutRegistry.resolveModifiers(...a),
  getAll: () => HostKeyboardShortcutRegistry.getAll(),
  getEffective: (...a: Parameters<Registry['getEffective']>) => HostKeyboardShortcutRegistry.getEffective(...a),
  findOwner: (...a: Parameters<Registry['findOwner']>) => HostKeyboardShortcutRegistry.findOwner(...a),
  getAllForDisplay: () => HostKeyboardShortcutRegistry.getAllForDisplay(),
  getForPlugin: (...a: Parameters<Registry['getForPlugin']>) => HostKeyboardShortcutRegistry.getForPlugin(...a),
  getConflicts: () => HostKeyboardShortcutRegistry.getConflicts(),
  formatShortcutKeys: (...a: Parameters<Registry['formatShortcutKeys']>) => HostKeyboardShortcutRegistry.formatShortcutKeys(...a),
  formatShortcut: (...a: Parameters<Registry['formatShortcut']>) => HostKeyboardShortcutRegistry.formatShortcut(...a),
});

type Providers = typeof HostFeatureProviders;

const setProvider_ =
  <P>(name: string, set: (provider: P | null) => void) =>
  (provider: P): void => {
    if (!provider || typeof provider !== 'object') {
      throw new TypeError(`FeatureProviders.${name}: a provider object is required; the host releases a plugin's providers when it is destroyed.`);
    }
    set(provider);
  };

/** Optional features a plugin provides to the core (time replay, watched objects, sensor overlays, ...). */
export const FeatureProviders = Object.freeze({
  get timeReplay() {
    return HostFeatureProviders.timeReplay;
  },
  get watchedObjects() {
    return HostFeatureProviders.watchedObjects;
  },
  get fieldOfView() {
    return HostFeatureProviders.fieldOfView;
  },
  get surveillanceFence() {
    return HostFeatureProviders.surveillanceFence;
  },
  get propRateControl() {
    return HostFeatureProviders.propRateControl;
  },
  get nightToggle() {
    return HostFeatureProviders.nightToggle;
  },
  get worlds() {
    return HostFeatureProviders.worlds;
  },
  get meshModel() {
    return HostFeatureProviders.meshModel;
  },
  setTimeReplay: setProvider_<Parameters<Providers['setTimeReplay']>[0] & object>('setTimeReplay', (p) => HostFeatureProviders.setTimeReplay(p)),
  setWatchedObjects: setProvider_<Parameters<Providers['setWatchedObjects']>[0] & object>('setWatchedObjects', (p) => HostFeatureProviders.setWatchedObjects(p)),
  setFieldOfView: setProvider_<Parameters<Providers['setFieldOfView']>[0] & object>('setFieldOfView', (p) => HostFeatureProviders.setFieldOfView(p)),
  setSurveillanceFence: setProvider_<Parameters<Providers['setSurveillanceFence']>[0] & object>('setSurveillanceFence', (p) => HostFeatureProviders.setSurveillanceFence(p)),
  setPropRateControl: setProvider_<Parameters<Providers['setPropRateControl']>[0] & object>('setPropRateControl', (p) => HostFeatureProviders.setPropRateControl(p)),
  setNightToggle: setProvider_<Parameters<Providers['setNightToggle']>[0] & object>('setNightToggle', (p) => HostFeatureProviders.setNightToggle(p)),
  setWorlds: setProvider_<Parameters<Providers['setWorlds']>[0] & object>('setWorlds', (p) => HostFeatureProviders.setWorlds(p)),
  setMeshModel: setProvider_<Parameters<Providers['setMeshModel']>[0] & object>('setMeshModel', (p) => HostFeatureProviders.setMeshModel(p)),
  isAnySensorOverlayActive: (): boolean => HostFeatureProviders.isAnySensorOverlayActive(),
});

/** What plugins may do with the focus target: read the ids and objects, and request a selection. */
export type FocusTargetView = Omit<HostFocusTarget, 'reset' | 'setSelectionHandler' | 'setPrimaryId'>;

const focusView_: FocusTargetView = Object.freeze({
  get primaryId() {
    return HostFocusTarget.getInstance().primaryId;
  },
  get secondaryId() {
    return HostFocusTarget.getInstance().secondaryId;
  },
  get lastSatCameraType() {
    return HostFocusTarget.getInstance().lastSatCameraType;
  },
  set lastSatCameraType(type) {
    HostFocusTarget.getInstance().lastSatCameraType = type;
  },
  setSecondaryId: (id: number) => HostFocusTarget.getInstance().setSecondaryId(id),
  requestSelect: (id: number) => HostFocusTarget.getInstance().requestSelect(id),
  requestSecondary: (id: number, isPreventToast?: boolean) => HostFocusTarget.getInstance().requestSecondary(id, isPreventToast),
  getPrimaryObject: ((type) => HostFocusTarget.getInstance().getPrimaryObject(type)) as FocusTargetView['getPrimaryObject'],
  getSecondaryObject: ((type) => HostFocusTarget.getInstance().getSecondaryObject(type)) as FocusTargetView['getSecondaryObject'],
  batch: (fn: () => void) => HostFocusTarget.getInstance().batch(fn),
} as unknown as FocusTargetView);

/** The engine's primary and secondary focus ids (written by `SatSelection`). */
export const FocusTarget: { readonly getInstance: () => FocusTargetView } = Object.freeze({ getInstance: (): FocusTargetView => focusView_ });
