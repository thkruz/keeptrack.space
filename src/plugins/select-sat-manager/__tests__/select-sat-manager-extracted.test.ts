/* eslint-disable @typescript-eslint/no-explicit-any */
import { Planet } from '@app/app/objects/planet';
import * as deepSpaceFocus from '@app/app/ui/deep-space-focus';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { PlanetsMenuPlugin } from '@app/plugins/planets-menu/planets-menu';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SelectSatManager extracted helpers', () => {
  let manager: SelectSatManager;
  const m = () => manager as any;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = new SelectSatManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isInsideEarth_', () => {
    it('is true only for a non-Earth object at the origin', () => {
      const check = (o: unknown) => (SelectSatManager as any).isInsideEarth_(o);

      expect(check({ name: 'X', position: { x: 0, y: 0, z: 0 } })).toBe(true);
      expect(check({ name: 'Earth', position: { x: 0, y: 0, z: 0 } })).toBe(false);
      expect(check({ name: 'X', position: { x: 1, y: 0, z: 0 } })).toBe(false);
      expect(check({ name: 'X', position: { x: 0, y: 1, z: 0 } })).toBe(false);
      expect(check({ name: 'X', position: { x: 0, y: 0, z: 1 } })).toBe(false);
      expect(check({ name: 'X' })).toBe(false);
    });
  });

  describe('selectByType_', () => {
    it('routes a sensor type to selectSensorObject_ and stops', () => {
      const sensor = vi.spyOn(m(), 'selectSensorObject_').mockImplementation(() => undefined);

      expect(m().selectByType_({ type: SpaceObjectType.OPTICAL })).toBe(false);
      expect(sensor).toHaveBeenCalledTimes(1);
    });

    it('selects satellites and missiles and continues', () => {
      const select = vi.spyOn(m(), 'selectSatObject_').mockImplementation(() => undefined);

      expect(m().selectByType_({ type: SpaceObjectType.PAYLOAD })).toBe(true);
      expect(m().selectByType_({ type: SpaceObjectType.BALLISTIC_MISSILE })).toBe(true);
      expect(select).toHaveBeenCalledTimes(2);
    });

    it('sends celestial types to changePlanet and stops', () => {
      const change = vi.fn();

      vi.spyOn(PluginRegistry, 'getPlugin').mockImplementation(((c: unknown) => (c === PlanetsMenuPlugin ? { changePlanet: change } : null)) as never);

      expect(m().selectByType_({ type: SpaceObjectType.MOON, name: 'Moon' })).toBe(false);
      expect(change).toHaveBeenCalledWith('Moon');
    });

    it('ignores agencies, launch sites and stars silently, and logs an unknown type', () => {
      const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

      expect(m().selectByType_({ type: SpaceObjectType.STAR })).toBe(false);
      expect(m().selectByType_({ type: SpaceObjectType.LAUNCH_SITE })).toBe(false);
      expect(m().selectByType_({ type: SpaceObjectType.PAYLOAD_OWNER })).toBe(false);
      expect(log).not.toHaveBeenCalled();

      expect(m().selectByType_({ type: 9999 })).toBe(false);
      expect(log).toHaveBeenCalledTimes(1);
    });
  });

  describe('routeActiveObject_', () => {
    it('toasts and stops for an object inside Earth', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
      const byType = vi.spyOn(m(), 'selectByType_');

      toast.mockClear();
      expect(m().routeActiveObject_({ name: 'X', type: SpaceObjectType.PAYLOAD, position: { x: 0, y: 0, z: 0 } })).toBe(false);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(byType).not.toHaveBeenCalled();
    });

    it('routes a Planet dot to the deep-space focus helper or to changePlanet', () => {
      const focus = vi.spyOn(deepSpaceFocus, 'focusDeepSpaceSatellite').mockImplementation(() => undefined as never);
      const change = vi.fn();
      const planet = Object.assign(Object.create(Planet.prototype), { name: 'Voyager 1', type: SpaceObjectType.PAYLOAD });
      const scene = vi.spyOn(ServiceLocator, 'getScene');

      vi.spyOn(PluginRegistry, 'getPlugin').mockImplementation(((c: unknown) => (c === PlanetsMenuPlugin ? { changePlanet: change } : null)) as never);

      scene.mockReturnValue({ deepSpaceSatellites: { 'Voyager 1': {} } } as never);
      expect(m().routeActiveObject_(planet)).toBe(false);
      expect(focus).toHaveBeenCalledWith('Voyager 1');
      expect(change).not.toHaveBeenCalled();

      scene.mockReturnValue({ deepSpaceSatellites: {} } as never);
      expect(m().routeActiveObject_(planet)).toBe(false);
      expect(change).toHaveBeenCalledWith('Voyager 1');
    });

    it('delegates other objects to selectByType_', () => {
      vi.spyOn(m(), 'selectByType_').mockReturnValue(true);

      expect(m().routeActiveObject_({ name: 'X', type: SpaceObjectType.PAYLOAD, position: { x: 1, y: 0, z: 0 } })).toBe(true);
    });
  });

  describe('resolveSecondarySatObj_', () => {
    it('stores null and continues when the object does not exist', () => {
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(null as never);

      expect(m().resolveSecondarySatObj_(5, true)).toBe(true);
      expect(m().secondarySatObj).toBeNull();
    });
  });
});
