import * as deepSpaceFocus from '@app/app/ui/deep-space-focus';
import { SatSelection } from '@app/app/ui/sat-selection';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { Planet } from '@app/engine/objects/planet';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SatSelection extracted helpers', () => {
  let manager: SatSelection;
  const m = () => manager as any;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = SatSelection.getInstance();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isInsideEarth_', () => {
    it('is true only for a non-Earth object at the origin', () => {
      const check = (o: unknown) => (SatSelection as any).isInsideEarth_(o);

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

    it('ignores agencies and launch sites silently, and logs an unknown type', () => {
      const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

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

    it('only reports a clicked planet, moon, far spacecraft or star: the camera stays', () => {
      const focus = vi.spyOn(deepSpaceFocus, 'focusDeepSpaceSatellite').mockImplementation(() => undefined as never);
      const change = vi.fn();
      const clicked = vi.fn();
      const planet = (name: string) => Object.assign(Object.create(Planet.prototype), { name, type: SpaceObjectType.PAYLOAD });

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ deepSpaceSatellites: { 'Voyager 1': {} } } as never);
      EventBus.getInstance().on(EventBusEvent.planetSelected, change);
      EventBus.getInstance().on(EventBusEvent.skyObjectClicked, clicked);

      expect(m().routeActiveObject_(planet('Voyager 1'))).toBe(false);
      expect(m().routeActiveObject_(planet('Mars'))).toBe(false);
      expect(m().routeActiveObject_({ name: 'Moon', type: SpaceObjectType.MOON })).toBe(false);
      expect(m().routeActiveObject_({ name: 'Rigel', type: SpaceObjectType.STAR, ra: 1, dec: 0 })).toBe(false);

      expect(clicked.mock.calls.map(([o]) => [o.kind, o.name])).toEqual([
        ['spacecraft', 'Voyager 1'],
        ['body', 'Mars'],
        ['body', 'Moon'],
        ['star', 'Rigel'],
      ]);
      expect(focus).not.toHaveBeenCalled();
      expect(change).not.toHaveBeenCalled();
    });

    it('flyToBody goes to a far spacecraft with the focus helper and to anything else through the planets menu', () => {
      const focus = vi.spyOn(deepSpaceFocus, 'focusDeepSpaceSatellite').mockImplementation(() => undefined as never);
      const change = vi.fn();

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ deepSpaceSatellites: { 'Voyager 1': {} } } as never);
      EventBus.getInstance().on(EventBusEvent.planetSelected, change);

      SatSelection.flyToBody('Voyager 1');
      expect(focus).toHaveBeenCalledWith('Voyager 1');
      expect(change).not.toHaveBeenCalled();

      SatSelection.flyToBody('Mars');
      expect(change).toHaveBeenCalledWith('Mars');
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
