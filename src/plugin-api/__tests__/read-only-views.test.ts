/**
 * Runtime half of the read-only view contract (review finding 4): the view objects are frozen, the small members are
 * frozen copies that cannot write back to the app, and the group commands accept only app groups.
 * The compile-time half is test/type-tests/plugin-api/read-only-views.ts.
 */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { createGroup, filterGroupIds, getCatalog, getGroups, getInput, getSensors, selectGroup, setGroupOverlayHidden } from '@keeptrack/plugin-api';
import { GroupType } from '@keeptrack/plugin-api/catalog';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { vi } from 'vitest';

describe('Plugin API 2.0 read-only views', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('the four view objects are frozen and refuse new or replaced members', () => {
    for (const view of [getCatalog(), getSensors(), getGroups(), getInput()]) {
      expect(Object.isFrozen(view)).toBe(true);
      expect(() => {
        (view as unknown as Record<string, unknown>).numObjects = 0;
      }).toThrow(TypeError);
      expect(() => {
        (view as unknown as Record<string, unknown>).extra = 1;
      }).toThrow(TypeError);
    }
  });

  it('the catalog view does not expose the link manager and copies constellation ids', () => {
    const catalog = getCatalog();
    const cm = ServiceLocator.getCatalogManager();

    expect('satLinkManager' in catalog).toBe(false);
    (cm as unknown as { satLinkManager: Record<string, number[]> }).satLinkManager = { aehf: [1, 2] } as never;
    const ids = catalog.getLinkConstellationIds('aehf');

    expect(ids).toEqual([1, 2]);
    expect(Object.isFrozen(ids)).toBe(true);
    expect(catalog.getLinkConstellationIds('wgs')).toEqual([]);
    expect(() => catalog.getLinkConstellationIds('gps' as never)).toThrow(RangeError);
    // The object cache stays the live array (a hot path), typed read-only.
    expect(catalog.objectCache).toBe(cm.objectCache);
  });

  it('sensor lists are frozen copies: writing to them throws and never reaches the sensor manager', () => {
    const sm = ServiceLocator.getSensorManager();
    const sensors = getSensors();
    const list = sensors.secondarySensors;

    expect(Object.isFrozen(list)).toBe(true);
    expect(list).not.toBe(sm.secondarySensors);
    expect(() => (list as unknown as unknown[]).push({})).toThrow(TypeError);
    expect(sm.secondarySensors.length).toBe(list.length);
    expect('currentTEARR' in sensors).toBe(false);
  });

  it('the group list is a frozen copy and the group commands accept only app groups', () => {
    const group = createGroup(GroupType.ID_LIST, [1, 2, 3]);

    expect(Object.isFrozen(getGroups().groupList)).toBe(true);
    filterGroupIds(group, (id) => id !== 2);
    expect(group.ids).toEqual([1, 3]);
    setGroupOverlayHidden(group, true);
    expect(group.isOverlayHidden).toBe(true);
    expect(group.hasObject(3)).toBe(true);
    const select = vi.spyOn(ServiceLocator.getGroupsManager(), 'selectGroup').mockImplementation(() => undefined);

    selectGroup(group);
    expect(select).toHaveBeenCalledWith(group);

    const fake = { ids: 'not a list', isOverlayHidden: false, hasObject: () => true } as never;

    expect(() => selectGroup(fake)).toThrow(TypeError);
    expect(() => setGroupOverlayHidden(fake, true)).toThrow(TypeError);
    expect(() => filterGroupIds(group, 'x' as never)).toThrow(TypeError);
    expect(() => setGroupOverlayHidden(group, 1 as never)).toThrow(TypeError);
  });

  it('the mouse is a frozen snapshot of latLon and dragPosition only', () => {
    const mouse = ServiceLocator.getInputManager().mouse;

    mouse.latLon = { lat: 10, lon: 20 } as never;
    const view = getInput().mouse;

    expect(view.latLon).toEqual({ lat: 10, lon: 20 });
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.latLon)).toBe(true);
    expect(Object.keys(view).sort()).toEqual(['dragPosition', 'latLon']);
    expect(() => {
      (view.latLon as { lat: number }).lat = 0;
    }).toThrow(TypeError);
    expect(mouse.latLon.lat).toBe(10);
  });
});
