import { MenuMode } from '@app/engine/core/interfaces';
import { describe, expect, it } from 'vitest';
import { DRAWER_TASK_GROUPS, drawerTaskPlacement } from '../drawer-task-groups';
import { compareDrawerItems, type DrawerItemData } from '../plugin-drawer-helpers';

describe('drawer task groups', () => {
  it('lists each plugin once', () => {
    const ids = Object.values(DRAWER_TASK_GROUPS).flat() as string[];

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps every group short enough to scan', () => {
    for (const ids of Object.values(DRAWER_TASK_GROUPS)) {
      expect(ids.length).toBeLessThanOrEqual(13);
    }
  });

  it('uses the table over the plugin MenuMode', () => {
    expect(drawerTaskPlacement('FilterMenuPlugin', [MenuMode.SETTINGS, MenuMode.ALL]).group).toBe('task-find');
    expect(drawerTaskPlacement('LinkBudgetPlugin', [MenuMode.EXPERIMENTAL]).group).toBe('task-sensors');
  });

  it('gives every MenuMode a group, so an external plugin always has a row', () => {
    const modes = Object.values(MenuMode).filter((m): m is MenuMode => typeof m === 'number');

    for (const mode of modes) {
      expect(Object.hasOwn(DRAWER_TASK_GROUPS, drawerTaskPlacement('ExternalPlugin', [mode]).group)).toBe(true);
    }
    expect(drawerTaskPlacement('ExternalPlugin', []).group).toBe('task-find');
    expect(drawerTaskPlacement('ExternalPlugin', [MenuMode.TOOLS]).group).toBe('task-other');
  });

  it('sorts by table position first, then by icon order for unlisted plugins', () => {
    const row = (id: string, rank: number, order: number) => ({ id, rank, order }) as DrawerItemData;
    const rows = [row('ext-b', Number.MAX_SAFE_INTEGER, 9), row('second', 1, 0), row('ext-a', Number.MAX_SAFE_INTEGER, 2), row('first', 0, 600)];

    expect(rows.sort(compareDrawerItems).map((r) => r.id)).toEqual(['first', 'second', 'ext-a', 'ext-b']);
  });
});
