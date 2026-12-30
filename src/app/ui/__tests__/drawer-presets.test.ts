import { describe, expect, it } from 'vitest';
import { DRAWER_PRESET_VERSION, getPresetOpenGroups } from '../drawer-presets';
import { DRAWER_TASK_GROUPS } from '../drawer-task-groups';
import { defaultOpenGroupKeys, isGroupExpanded } from '../plugin-drawer-helpers';

describe('drawer role presets (#124)', () => {
  it('has a version number', () => {
    expect(DRAWER_PRESET_VERSION).toBeGreaterThanOrEqual(1);
  });

  it('explorer, unknown and missing roles use the app default (empty list)', () => {
    expect(getPresetOpenGroups('explorer')).toEqual([]);
    expect(getPresetOpenGroups('wizard')).toEqual([]);
    expect(getPresetOpenGroups('toString')).toEqual([]);
    expect(getPresetOpenGroups(null)).toEqual([]);
  });

  it('operator opens passes, sensors and close approaches', () => {
    const keys = getPresetOpenGroups('operator');

    expect(keys).toEqual(expect.arrayContaining(['task-passes', 'task-sensors', 'task-approaches']));
  });

  it('only names groups the drawer has', () => {
    for (const role of ['student', 'operator', 'developer']) {
      for (const key of getPresetOpenGroups(role)) {
        expect(key === 'dev-tools' || Object.hasOwn(DRAWER_TASK_GROUPS, key)).toBe(true);
      }
    }
  });

  it('returns a copy, so callers cannot mutate the table', () => {
    getPresetOpenGroups('developer').push('x');
    expect(getPresetOpenGroups('developer')).not.toContain('x');
  });

  it('a preset never overrides a group the user collapsed or opened', () => {
    const sensors = 'task-sensors';
    const open = defaultOpenGroupKeys(['task-find', sensors], getPresetOpenGroups('operator'));

    expect(isGroupExpanded(sensors, {}, open)).toBe(true);
    expect(isGroupExpanded(sensors, { [sensors]: false }, open)).toBe(false);
    expect(isGroupExpanded('task-find', { 'task-find': true }, defaultOpenGroupKeys([], ['x']))).toBe(true);
  });
});
