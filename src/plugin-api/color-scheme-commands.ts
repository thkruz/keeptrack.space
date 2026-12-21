/**
 * Colour scheme commands (Plugin API 2.0, v14). Plugins read the active scheme through `getColorSchemeManager()`,
 * but switch, register and edit schemes only through these functions. Each one validates its input and leaves the
 * colour buffers consistent; `registerColorScheme` and `hideTransparentObjects` return a `Disposable` that undoes
 * them, so pass it to `this.scope_.track(...)`.
 *
 * Availability: the colour scheme manager exists once the renderer is up. Before that (or in a test without the
 * app) every command throws {@link PluginApiUnavailableError}. Call them from `init()` hooks or later.
 *
 * Stability: stable from Plugin API 2.0.
 */

import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { ColorScheme } from '@app/engine/rendering/color-schemes/color-scheme';
import { PluginApiUnavailableError } from './catalog-commands';
import { type RgbaColor, updateObjectColors } from './settings';

const manager_ = (fn: string) => {
  const colorSchemeManager = ServiceLocator.getColorSchemeManager();

  if (!colorSchemeManager) {
    throw new PluginApiUnavailableError(`${fn}: the colour scheme manager is not ready; call it from init() hooks or later.`);
  }

  return colorSchemeManager;
};

const instances_ = (fn: string) => manager_(fn).colorSchemeInstances as unknown as Record<string, ColorScheme | undefined>;

/**
 * Adds a colour scheme under `id` so the colours menu and `applyColorScheme` can find it. The Disposable removes
 * it again if the slot still holds this scheme. Throws a RangeError when another scheme already uses the id.
 */
export function registerColorScheme(id: string, scheme: ColorScheme): Disposable {
  const instances = instances_('registerColorScheme');

  if (typeof id !== 'string' || id.length === 0) {
    throw new RangeError('registerColorScheme: id must be a non-empty string');
  }
  if (!scheme || typeof scheme !== 'object') {
    throw new TypeError(`registerColorScheme(${id}): scheme must be a ColorScheme`);
  }
  if (instances[id] && instances[id] !== scheme) {
    throw new RangeError(`registerColorScheme: a different scheme is already registered as ${id}`);
  }
  instances[id] = scheme;

  return toDisposable(() => {
    if (instances[id] === scheme) {
      delete instances[id];
    }
  });
}

export interface ApplyColorSchemeOptions {
  /** Colour only the selected group with this scheme (`true`) or the whole catalog (`false`). Unchanged when omitted. */
  useGroup?: boolean;
  /** Recolour every object even when the scheme is already active. Default `true`. */
  force?: boolean;
}

/**
 * Switches the active colour scheme, by registered id or by instance. Emits `colorSchemeLayerChange` once (from the
 * manager). Throws a RangeError for an unknown id.
 */
export function applyColorScheme(scheme: string | ColorScheme, options: ApplyColorSchemeOptions = {}): void {
  const colorSchemeManager = manager_('applyColorScheme');
  let instance: ColorScheme | undefined;

  if (typeof scheme === 'string') {
    instance = (colorSchemeManager.colorSchemeInstances as unknown as Record<string, ColorScheme | undefined>)[scheme];
    instance ??= Object.values(colorSchemeManager.colorSchemeInstances as unknown as Record<string, ColorScheme>).find((s) => s?.id === scheme);
  } else {
    instance = scheme;
  }
  if (!instance) {
    throw new RangeError(`applyColorScheme: no colour scheme is registered as ${String(scheme)}`);
  }
  if (typeof options.useGroup === 'boolean') {
    colorSchemeManager.isUseGroupColorScheme = options.useGroup;
  }
  colorSchemeManager.setColorScheme(instance, options.force ?? true);
}

/** Turns group colouring on or off and, unless `recalculate` is false, recomputes the colour buffers once. */
export function setGroupColoring(useGroup: boolean, options: { recalculate?: boolean } = {}): void {
  const colorSchemeManager = manager_('setGroupColoring');

  if (typeof useGroup !== 'boolean') {
    throw new TypeError('setGroupColoring: useGroup must be a boolean');
  }
  colorSchemeManager.isUseGroupColorScheme = useGroup;
  if (options.recalculate ?? true) {
    colorSchemeManager.calculateColorBuffers();
  }
}

const isUnitRgba_ = (value: unknown): value is RgbaColor => Array.isArray(value) && value.length === 4 && value.every((c) => typeof c === 'number' && c >= 0 && c <= 1);

/**
 * Sets one entry of a scheme's colour theme (default: the active scheme) to a copy of `color`. Does not recolour:
 * follow with `updateObjectColors` for the live colours, or `refreshColors(true)` after a batch.
 */
export function setColorThemeEntry(key: string, color: RgbaColor, options: { scheme?: { colorTheme: Record<string, unknown> } } = {}): void {
  const target = options.scheme ?? manager_('setColorThemeEntry').currentColorScheme;

  if (typeof key !== 'string' || key.length === 0) {
    throw new RangeError('setColorThemeEntry: key must be a non-empty string');
  }
  if (!isUnitRgba_(color)) {
    throw new RangeError(`setColorThemeEntry(${key}): colour must be four numbers from 0 to 1`);
  }
  (target.colorTheme as Record<string, unknown>)[key] = [...color];
}

/** Shows or hides one object-type layer (`objectTypeFlags`). Throws for an unknown flag or a non-boolean value. */
export function setObjectTypeFlag(flag: string, visible: boolean): void {
  const flags = manager_('setObjectTypeFlag').objectTypeFlags as Record<string, boolean>;

  if (!(flag in flags)) {
    throw new RangeError(`setObjectTypeFlag: unknown flag ${flag}`);
  }
  if (typeof visible !== 'boolean') {
    throw new TypeError(`setObjectTypeFlag(${flag}): visible must be a boolean`);
  }
  flags[flag] = visible;
}

/** Recomputes the colour buffers; `force` recolours every object, not only the ones that changed. */
export function refreshColors(force = false): void {
  manager_('refreshColors').calculateColorBuffers(force);
}

/**
 * Hides transparent (filtered-out) objects: the current transparent colour is kept as the saved one (the time
 * machine and the dark presets read it back) and the live colour becomes fully clear. The Disposable puts the
 * saved colour back.
 */
export function hideTransparentObjects(): Disposable {
  const orbitManager = ServiceLocator.getOrbitManager();

  if (!orbitManager) {
    throw new PluginApiUnavailableError('hideTransparentObjects: the orbit manager is not ready; call it from init() hooks or later.');
  }
  const saved = [...settingsManager.colors.transparent] as [number, number, number, number];

  orbitManager.tempTransColor = saved;
  updateObjectColors({ colors: { transparent: [0, 0, 0, 0] } });

  return toDisposable(() => {
    updateObjectColors({ colors: { transparent: [...saved] as RgbaColor } });
  });
}
