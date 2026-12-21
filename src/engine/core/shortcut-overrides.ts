import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import type { IKeyboardShortcut } from '../plugins/core/plugin-capabilities';

/** A user-chosen key combo that replaces a plugin's default for one shortcut. */
export interface ShortcutOverride {
  key: string;
  code?: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

export type ShortcutOverrideMap = Record<string, ShortcutOverride>;

/** Keys that only modify other keys; never a binding on their own. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead']);

/**
 * Stable id of a shortcut: its owning plugin plus the combo it was registered with.
 * The default combo never changes at runtime, so the id survives reloads and rebinding.
 */
export const shortcutId = (pluginId: string, shortcut: IKeyboardShortcut): string =>
  `${pluginId}|${shortcut.ctrl ? 'C' : ''}${shortcut.shift ? 'S' : ''}${shortcut.alt ? 'A' : ''}${shortcut.key ?? shortcut.code ?? ''}`;

/** True for a bare modifier press (Shift, Ctrl...), which cannot be bound alone. */
export const isModifierKey = (key: string): boolean => MODIFIER_KEYS.has(key);

/** Turn a key press into an override. Returns null for bare modifier presses. */
export const overrideFromEvent = (event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): ShortcutOverride | null => {
  if (isModifierKey(event.key)) {
    return null;
  }

  return {
    key: event.key,
    code: event.code || undefined,
    ctrl: event.ctrlKey || event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  };
};

/** Apply an override to a shortcut, giving the shortcut the dispatcher and the displays should use. */
export const applyOverride = (shortcut: IKeyboardShortcut, override: ShortcutOverride): IKeyboardShortcut => ({
  ...shortcut,
  key: override.key,
  code: override.code,
  ctrl: override.ctrl,
  shift: override.shift,
  alt: override.alt,
});

const isOverride = (value: unknown): value is ShortcutOverride => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;

  return typeof v.key === 'string' && v.key.length > 0 && typeof v.ctrl === 'boolean' && typeof v.shift === 'boolean' && typeof v.alt === 'boolean';
};

/**
 * The user's rebound shortcuts, kept in one account-scoped storage value
 * (a JSON map of shortcut id to combo). Reads are cached against the raw stored
 * string, so the per-keypress dispatch lookup costs one map read, and an account
 * sync that rewrites the value is picked up on the next key press.
 */
export class ShortcutOverrides {
  private static cachedRaw_: string | null | undefined;
  private static cachedMap_: ShortcutOverrideMap = {};
  private static readonly listeners_ = new Set<() => void>();

  /** Run `listener` after any binding is set, reset or cleared. Returns an unsubscribe function. */
  static onChange(listener: () => void): () => void {
    ShortcutOverrides.listeners_.add(listener);

    return () => ShortcutOverrides.listeners_.delete(listener);
  }

  static getAll(): Readonly<ShortcutOverrideMap> {
    const raw = PersistenceManager.getInstance().getItem(StorageKey.SHORTCUT_OVERRIDES);

    if (raw === ShortcutOverrides.cachedRaw_) {
      return ShortcutOverrides.cachedMap_;
    }

    const map: ShortcutOverrideMap = {};

    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {};

      if (typeof parsed === 'object' && parsed !== null) {
        for (const [id, value] of Object.entries(parsed)) {
          if (isOverride(value)) {
            map[id] = value;
          }
        }
      }
    } catch {
      // A corrupt value means no overrides; the next save replaces it.
    }

    ShortcutOverrides.cachedRaw_ = raw;
    ShortcutOverrides.cachedMap_ = map;

    return map;
  }

  static get(id: string): ShortcutOverride | undefined {
    return ShortcutOverrides.getAll()[id];
  }

  static set(id: string, override: ShortcutOverride): void {
    ShortcutOverrides.write_({ ...ShortcutOverrides.getAll(), [id]: override });
  }

  static reset(id: string): void {
    const next = { ...ShortcutOverrides.getAll() };

    delete next[id];
    ShortcutOverrides.write_(next);
  }

  static resetAll(): void {
    ShortcutOverrides.write_({});
  }

  private static write_(map: ShortcutOverrideMap): void {
    const pm = PersistenceManager.getInstance();

    if (Object.keys(map).length === 0) {
      pm.removeItem(StorageKey.SHORTCUT_OVERRIDES);
    } else {
      pm.saveItem(StorageKey.SHORTCUT_OVERRIDES, JSON.stringify(map));
    }
    ShortcutOverrides.notifyStoredChange();
  }

  /** The stored map changed outside these methods (an account sync, a profile switch, another tab): tell the listeners. */
  static notifyStoredChange(): void {
    ShortcutOverrides.cachedRaw_ = undefined;
    for (const listener of ShortcutOverrides.listeners_) {
      listener();
    }
  }
}
