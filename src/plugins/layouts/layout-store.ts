import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { UI_THEME_IDS, UiThemeId } from '@app/settings/ui-settings';

/** One saved arrangement of the interface. A missing (undefined) field means "leave that part as it is". */
export interface SavedLayout {
  /** Unique id: `builtin:<role>` for the shipped ones, `user:<slug>` for saved ones. */
  id: string;
  /** Display name. Built-ins carry an empty name; the plugin shows a localized one. */
  name: string;
  /** Drawer role (see drawer-presets.ts). */
  role?: string | null;
  /** Plugin ids of the open bottom-menu plugins. */
  menus?: string[];
  /** Color scheme id (a key of ColorSchemeManager.colorSchemeInstances). */
  colorScheme?: string;
  /** Sensor objName, or null for "no sensor". */
  sensor?: string | null;
  statusBar?: { visible: boolean; hiddenItems: string[] };
  theme?: UiThemeId;
  isBuiltIn?: boolean;
}

/** Built-ins follow the drawer roles; developers keep the default arrangement and have none. */
export const BUILT_IN_LAYOUTS: readonly SavedLayout[] = [
  { id: 'builtin:explorer', name: '', role: 'explorer', isBuiltIn: true, statusBar: { visible: true, hiddenItems: [] } },
  { id: 'builtin:student', name: '', role: 'student', isBuiltIn: true, colorScheme: 'CelestrakColorScheme', statusBar: { visible: true, hiddenItems: [] } },
  {
    id: 'builtin:operator',
    name: '',
    role: 'operator',
    isBuiltIn: true,
    menus: ['SensorListPlugin'],
    colorScheme: 'ObjectTypeColorScheme',
    statusBar: { visible: true, hiddenItems: [] },
  },
];

const isStringArray_ = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');

/** Keep only well-formed fields of a stored entry; returns null when it is unusable. */
const sanitize_ = (raw: unknown): SavedLayout | null => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const r = raw as Record<string, unknown>;

  if (typeof r.id !== 'string' || typeof r.name !== 'string' || r.name.trim() === '' || r.id.startsWith('builtin:')) {
    return null;
  }
  const layout: SavedLayout = { id: r.id, name: r.name };

  if (typeof r.role === 'string' || r.role === null) {
    layout.role = r.role as string | null;
  }
  if (isStringArray_(r.menus)) {
    layout.menus = r.menus;
  }
  if (typeof r.colorScheme === 'string') {
    layout.colorScheme = r.colorScheme;
  }
  if (typeof r.sensor === 'string' || r.sensor === null) {
    layout.sensor = r.sensor as string | null;
  }
  const sb = r.statusBar as { visible?: unknown; hiddenItems?: unknown } | undefined;

  if (sb && typeof sb.visible === 'boolean' && isStringArray_(sb.hiddenItems)) {
    layout.statusBar = { visible: sb.visible, hiddenItems: sb.hiddenItems };
  }
  if (typeof r.theme === 'string' && (UI_THEME_IDS as readonly string[]).includes(r.theme)) {
    layout.theme = r.theme as UiThemeId;
  }

  return layout;
};

/** Saved layouts in the user's account. Built-ins are code, never stored, so they stay read-only. */
export class LayoutStore {
  /** The user's saved layouts, oldest first. */
  static loadUserLayouts(): SavedLayout[] {
    const raw = PersistenceManager.getInstance().getItem(StorageKey.SAVED_LAYOUTS);

    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw) as unknown;

      return Array.isArray(parsed) ? parsed.map(sanitize_).filter((l): l is SavedLayout => l !== null) : [];
    } catch {
      return [];
    }
  }

  static getById(id: string): SavedLayout | null {
    return [...BUILT_IN_LAYOUTS, ...LayoutStore.loadUserLayouts()].find((l) => l.id === id) ?? null;
  }

  /** Save under a name; a user layout with the same name (case-insensitive) is replaced. Returns the stored layout. */
  static save(layout: Omit<SavedLayout, 'id'>): SavedLayout {
    const name = layout.name.trim();
    const list = LayoutStore.loadUserLayouts();
    const existing = list.find((l) => l.name.toLowerCase() === name.toLowerCase());
    const id = existing?.id ?? `user:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const stored: SavedLayout = { ...layout, name, id, isBuiltIn: undefined };

    delete stored.isBuiltIn;
    LayoutStore.write_(existing ? list.map((l) => (l.id === id ? stored : l)) : [...list, stored]);

    return stored;
  }

  /** Delete a user layout. Built-ins and unknown ids return false. */
  static delete(id: string): boolean {
    const list = LayoutStore.loadUserLayouts();
    const next = list.filter((l) => l.id !== id);

    if (next.length === list.length) {
      return false;
    }
    LayoutStore.write_(next);

    return true;
  }

  private static write_(list: SavedLayout[]): void {
    PersistenceManager.getInstance().saveItem(StorageKey.SAVED_LAYOUTS, JSON.stringify(list));
  }
}
