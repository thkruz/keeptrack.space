/* eslint-disable dot-notation */
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { BaseObject, Degrees } from '@ootk/src/main';
import { vi } from 'vitest';
import { FrustumMesh, FrustumSettings } from '../frustum-mesh';
import { FrustumMeshFactory } from '../frustum-mesh-factory';

type Stub = { obj: { id: number }; targetObj?: { id: number }; azimuthOffset: number; elevationOffset: number };

const stub = (id: number, targetId?: number, az = 0, el = 0): Stub => ({
  obj: { id },
  targetObj: targetId === undefined ? undefined : { id: targetId },
  azimuthOffset: az,
  elevationOffset: el,
});

const make = (stubs: Stub[]) => {
  const factory = new FrustumMeshFactory();

  factory['meshes'].push(...(stubs as unknown as FrustumMesh[]));

  return factory;
};

const ids = (list: FrustumMesh[]) => list.map((m) => (m as unknown as Stub).obj.id);

describe('FrustumMeshFactory', () => {
  let emit: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('cache lookup and generateMesh', () => {
    it('finds a mesh only when source, target and offsets all match', () => {
      const a = stub(1, undefined, 0, 0);
      const factory = make([a, stub(1, 2), stub(1, undefined, 5, 0), stub(1, undefined, 0, 5)]);

      expect(factory.checkCacheForMesh_({ id: 1 } as BaseObject)).toBe(a);
      expect(factory.checkCacheForMesh_({ id: 3 } as BaseObject)).toBeUndefined();
      expect(factory.checkCacheForMesh_({ id: 1 } as BaseObject, { id: 2 } as BaseObject)).toBe(factory['meshes'][1]);
      expect(factory.checkCacheForMesh_({ id: 1 } as BaseObject, { id: 9 } as BaseObject)).toBeUndefined();
      expect(factory.checkCacheForMesh_({ id: 1 } as BaseObject, undefined, 5 as Degrees, 0 as Degrees)).toBe(factory['meshes'][2]);
      expect(factory.checkCacheForMesh_({ id: 1 } as BaseObject, undefined, 0 as Degrees, 5 as Degrees)).toBe(factory['meshes'][3]);
      expect(factory.checkCacheForMesh_({ id: 1 } as BaseObject, undefined, 7 as Degrees, 7 as Degrees)).toBeUndefined();
    });

    it('does not create a mesh that is already cached', () => {
      const factory = make([stub(1)]);
      const create = vi.spyOn(factory, 'create_').mockImplementation(() => undefined);

      factory.generateMesh({ id: 1 } as BaseObject);

      expect(create).not.toHaveBeenCalled();
    });

    it('creates a mesh with the default settings for a new object', () => {
      const factory = make([stub(1)]);
      const create = vi.spyOn(factory, 'create_').mockImplementation(() => undefined);

      factory.generateMesh({ id: 2 } as BaseObject);

      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][1]).toBe(factory['defaultFrustumSettings_']);
    });

    it('uses the offsets and target from supplied settings when checking the cache', () => {
      const factory = make([stub(1, 4, 10, 20)]);
      const create = vi.spyOn(factory, 'create_').mockImplementation(() => undefined);
      const settings = { targetObj: { id: 4 }, azimuthOffset: 10, elevationOffset: 20 } as unknown as FrustumSettings;

      factory.generateMesh({ id: 1 } as BaseObject, settings);
      factory.generateMesh({ id: 1 } as BaseObject, { ...settings, azimuthOffset: 11 });

      expect(create).toHaveBeenCalledTimes(1);
    });
  });

  describe('mesh category getters', () => {
    const factory = () => make([stub(1), stub(2, 7), stub(3, undefined, 5, 0), stub(4, undefined, 0, 5), stub(5, 9, 5, 5)]);

    it('earthCenterMeshes are the targetless, zero-offset meshes', () => {
      expect(ids(factory().earthCenterMeshes)).toEqual([1]);
    });

    it('freeDirectionMeshes are the targetless meshes with any offset', () => {
      expect(ids(factory().freeDirectionMeshes)).toEqual([3, 4]);
    });

    it('satToSatMeshes are the meshes with a target', () => {
      expect(ids(factory().satToSatMeshes)).toEqual([2, 5]);
    });
  });

  describe('removal', () => {
    const build = () => make([stub(1), stub(1, 2), stub(1, undefined, 5, 5), stub(3)]);

    it('removeBySourceAndTarget removes the matching source/target pair and always notifies', () => {
      const factory = build();

      factory.removeBySourceAndTarget(1, 2);

      expect(ids(factory['meshes'])).toEqual([1, 1, 3]);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.FrustumMeshUpdate);
    });

    it('removeBySourceAndTarget treats -1 as no target and ignores a missing pair', () => {
      const factory = build();

      factory.removeBySourceAndTarget(3, 8);
      expect(factory['meshes']).toHaveLength(4);

      factory.removeBySourceAndTarget(3, -1);
      expect(ids(factory['meshes'])).toEqual([1, 1, 1]);
    });

    it('removeByAttributes removes exactly the mesh with those offsets', () => {
      const factory = build();

      factory.removeByAttributes(1, -1, 5 as Degrees, 5 as Degrees);

      expect(factory['meshes']).toHaveLength(3);
      expect(factory['meshes'].some((m) => (m as unknown as Stub).azimuthOffset === 5)).toBe(false);
    });

    it('removeByAttributes leaves everything when any attribute differs', () => {
      const factory = build();

      factory.removeByAttributes(1, -1, 5 as Degrees, 4 as Degrees);
      factory.removeByAttributes(1, -1, 4 as Degrees, 5 as Degrees);
      factory.removeByAttributes(1, 2, 5 as Degrees, 5 as Degrees);
      factory.removeByAttributes(9, -1, 5 as Degrees, 5 as Degrees);

      expect(factory['meshes']).toHaveLength(4);
      expect(emit).toHaveBeenCalledTimes(4);
    });

    it('removeByObjectId removes the first mesh for that object', () => {
      const factory = build();

      factory.removeByObjectId(1);

      expect(factory['meshes']).toHaveLength(3);
      expect((factory['meshes'][0] as unknown as Stub).targetObj?.id).toBe(2);
    });
  });
});
