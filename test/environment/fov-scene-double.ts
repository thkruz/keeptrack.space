/**
 * A scene double for the field-of-view commands (setFovCone, setFovFrustum, findFovMesh, listFovMeshes,
 * removeFovMesh, clearFovMeshes, setDefaultFovConeOptions in src/plugin-api/scene.ts).
 *
 * The commands keep their own lookup, validation and removal logic; this double only stands in for the
 * GL-backed cone and frustum factories, keeping their `meshes` arrays and the shape of each mesh. Tests built
 * on it assert on what the commands leave in the scene (or on `listFovMeshes()`), not on factory calls.
 */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { vi } from 'vitest';

export interface FakeFovObject {
  id: number;
  name: string;
}

export interface FakeFovMesh {
  obj: FakeFovObject;
  targetObj?: FakeFovObject;
  color: [number, number, number, number];
  fieldOfView?: number;
  horizontalFov?: number;
  verticalFov?: number;
  nearDistance?: number;
  farDistance?: number;
  rollAngle?: number;
  azimuthOffset?: number;
  elevationOffset?: number;
  editSettings: ReturnType<typeof vi.fn>;
}

const DEFAULT_COLOR_: [number, number, number, number] = [0.2, 1, 1, 0.15];

const mkMesh_ = (obj: FakeFovObject, settings: Record<string, unknown> = {}): FakeFovMesh => {
  const mesh = { obj, ...settings, color: (settings.color as FakeFovMesh['color'] | undefined) ?? DEFAULT_COLOR_ } as FakeFovMesh;

  mesh.editSettings = vi.fn((next: Record<string, unknown>) => {
    Object.assign(mesh, next, { color: next.color ?? mesh.color });
  });

  return mesh;
};

/**
 * Install cone and frustum factory doubles on the current scene, and resolve catalog ids to `{ id, name }`
 * objects (names from `names`, `SAT-<id>` otherwise). Call after setupStandardEnvironment.
 */
export const installFovSceneDouble = (names: Record<number, string> = {}) => {
  const coneDefaults = { fieldOfView: 3, color: DEFAULT_COLOR_ } as Record<string, unknown>;
  const cone = {
    meshes: [] as FakeFovMesh[],
    generateMesh: vi.fn((obj: FakeFovObject, settings?: Record<string, unknown>) => {
      cone.meshes.push(mkMesh_(obj, { ...(settings ?? coneDefaults), color: settings?.color ?? coneDefaults.color }));
    }),
    remove: vi.fn((index: number) => {
      cone.meshes.splice(index, 1);
    }),
    editSettings: vi.fn((settings: Record<string, unknown>) => {
      Object.assign(coneDefaults, settings);
    }),
    defaults: coneDefaults,
  };
  const frustum = {
    meshes: [] as FakeFovMesh[],
    generateMesh: vi.fn((obj: FakeFovObject, settings: Record<string, unknown>) => {
      frustum.meshes.push(mkMesh_(obj, settings));
    }),
    remove: vi.fn((index: number) => {
      frustum.meshes.splice(index, 1);
    }),
  };
  const scene = ServiceLocator.getScene() as unknown as Record<string, unknown>;

  scene.coneFactory = cone;
  scene.frustumFactory = frustum;

  const objects = new Map<number, FakeFovObject>();
  const objectFor = (id: number): FakeFovObject | null => {
    if (typeof id !== 'number' || id < 0) {
      return null;
    }
    if (!objects.has(id)) {
      objects.set(id, { id, name: names[id] ?? `SAT-${id}` });
    }

    return objects.get(id) ?? null;
  };

  vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockImplementation(((id: number) => objectFor(id)) as never);

  return { cone, frustum, objectFor };
};
