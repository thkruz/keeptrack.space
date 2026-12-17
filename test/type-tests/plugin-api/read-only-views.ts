/**
 * Compile-time contract of the catalog, sensor, groups and input views (Plugin API 2.0, docs/plugin-api.md,
 * "Read-only views"). Checked by `npm run typecheck`; never executed. Each `// @ts-expect-error` fails the check
 * when the error it guards disappears, so a writable field or a raw manager on a view turns this file red.
 */
import { createGroup, filterGroupIds, getCatalog, getGroups, getInput, getSensors, selectGroup, setGroupOverlayHidden } from '@keeptrack/plugin-api';
import { GroupType } from '@keeptrack/plugin-api/catalog';

export function readsStillWork(): number {
  const catalog = getCatalog();
  const sensors = getSensors();
  const groups = getGroups();
  const mouse = getInput().mouse;

  return (
    catalog.objectCache.length +
    catalog.getLinkConstellationIds('aehf').length +
    sensors.currentSensors.length +
    (groups.selectedGroup?.ids.length ?? 0) +
    mouse.latLon.lat +
    mouse.dragPosition[0]
  );
}

export function catalogWritesFail(): void {
  const catalog = getCatalog();

  // @ts-expect-error -- the catalog view's fields are read-only
  catalog.numObjects = 0;
  // @ts-expect-error -- the object cache is a live reference typed read-only
  catalog.objectCache[0] = catalog.objectCache[1];
  // @ts-expect-error -- no array mutator on the object cache
  catalog.objectCache.push(catalog.objectCache[0]);
  // @ts-expect-error -- the index is read-only
  catalog.sccIndex['25544'] = 0;
  // @ts-expect-error -- launch sites are read-only
  catalog.launchSites.CC.lat = 0;
  // @ts-expect-error -- the raw constellation link manager is not on the view; use getLinkConstellationIds
  void catalog.satLinkManager;
  // @ts-expect-error -- constellation ids are a frozen copy
  catalog.getLinkConstellationIds('wgs').push(1);
  // @ts-expect-error -- only the computed constellations are accepted
  catalog.getLinkConstellationIds('gps');
}

export function sensorWritesFail(): void {
  const sensors = getSensors();

  // @ts-expect-error -- the sensor lists are read-only (frozen copies)
  sensors.currentSensors.push(sensors.currentSensors[0]);
  // @ts-expect-error -- the sensor lists are read-only
  sensors.secondarySensors = [];
  // @ts-expect-error -- the sensor view has no currentTEARR; use getCurrentTearr()
  void sensors.currentTEARR;
}

export function groupWritesFail(): void {
  const group = createGroup(GroupType.ID_LIST, [1, 2, 3]);

  // @ts-expect-error -- group ids are a live reference typed read-only; use filterGroupIds
  group.ids = [];
  // @ts-expect-error -- no array mutator on group ids
  group.ids.push(4);
  // @ts-expect-error -- use setGroupOverlayHidden
  group.isOverlayHidden = true;
  // @ts-expect-error -- the group list is a frozen copy
  getGroups().groupList.mine = group;
  // @ts-expect-error -- the selected group is set with selectGroup
  getGroups().selectedGroup = group;
  // @ts-expect-error -- the orbit refresh is internal; selectGroup redraws
  group.updateOrbits();

  // The supported routes.
  filterGroupIds(group, (id) => id !== 2);
  setGroupOverlayHidden(group, true);
  selectGroup(group);
}

export function inputWritesFail(): void {
  const mouse = getInput().mouse;

  // @ts-expect-error -- the mouse snapshot is read-only
  mouse.latLon.lat = 0;
  // @ts-expect-error -- the mouse snapshot is read-only
  mouse.dragPosition[0] = 0;
  // @ts-expect-error -- the input manager's other mouse state is not on the view
  void mouse.isMouseMoving;
}
