import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ConeMesh } from '@app/engine/rendering/draw-manager/cone-mesh';
import { flatMapReferenceX, writeFlatMapVertices } from '@app/engine/rendering/draw-manager/flat-map-vertices';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import type { SurfaceLayer } from '../../three/surface-layer';
import { SensorFovMesh } from '../sensor-fov-mesh';

const MAP_WIDTH = 2 * Math.PI * RADIUS_OF_EARTH;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const camera = () => ServiceLocator.getMainCamera() as any;

beforeEach(() => {
  setupStandardEnvironment();
  camera().flatMapPanX = 0;
  camera().cameraType = CameraType.DEFAULT;
});
afterEach(() => vi.restoreAllMocks());

describe('flat map vertices', () => {
  it('puts a point at its longitude, latitude and scaled altitude', () => {
    const out = writeFlatMapVertices(new Float32Array([0, 7000, 0]), 0, 0, new Float32Array(3));

    expect(out[0]).toBeCloseTo((Math.PI / 2) * RADIUS_OF_EARTH, 1);
    expect(out[1]).toBeCloseTo(0, 6);
    expect(out[2]).toBeCloseTo((7000 - RADIUS_OF_EARTH) * 0.001, 5);
  });

  it('turns with the Earth', () => {
    const out = writeFlatMapVertices(new Float32Array([0, 7000, 0]), Math.PI / 2, 0, new Float32Array(3));

    expect(out[0]).toBeCloseTo(0, 1);
  });

  it('keeps a shape across the date line in one piece', () => {
    const at = (degrees: number) => [7000 * Math.cos((degrees * Math.PI) / 180), 7000 * Math.sin((degrees * Math.PI) / 180), 0];
    const reference = flatMapReferenceX(at(179)[0], at(179)[1], 0);
    const out = writeFlatMapVertices(new Float32Array([...at(179), ...at(-179)]), 0, reference, new Float32Array(6));

    expect(out[3] - out[0]).toBeCloseTo((2 / 360) * MAP_WIDTH, 0);
  });

  it('uses the copy of the map that the camera looks at', () => {
    camera().flatMapPanX = 2 * MAP_WIDTH;

    expect(flatMapReferenceX(7000, 0, 0)).toBeCloseTo(2 * MAP_WIDTH, 3);
  });
});

describe('a mesh without access to WebGL', () => {
  const surfaces = { fill: vi.fn(), surface: vi.fn(), release: vi.fn() };
  const build = () => {
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({
      get gl() {
        throw new Error('Unexpected WebGL access');
      },
    } as never);
    const mesh = new ConeMesh({ id: 0 } as never, { fieldOfView: 3 } as never);

    mesh.init();
    vi.clearAllMocks();

    return mesh;
  };

  it('hands its triangles to the layer and draws nothing itself', () => {
    const mesh = build();

    mesh.draw(surfaces as unknown as SurfaceLayer);

    expect(surfaces.fill).toHaveBeenCalledTimes(1);
    expect(surfaces.fill.mock.calls[0][0].length).toBe(102 * 3);
    expect(surfaces.fill.mock.calls[0][1].length).toBe(300);
    expect(surfaces.fill.mock.calls[0][3]).toEqual({ isPulled: true });
    expect(global.mocks.glMock.drawElements).not.toHaveBeenCalled();
  });

  it('sends flat vertices on the flat map', () => {
    const mesh = build();

    camera().cameraType = CameraType.FLAT_MAP;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (mesh as any).vertices_.fill(7000);
    mesh.draw(surfaces as unknown as SurfaceLayer);

    const sent = surfaces.fill.mock.calls[0][0] as Float32Array;

    expect(sent[2]).toBeCloseTo((Math.hypot(7000, 7000, 7000) - RADIUS_OF_EARTH) * 0.001, 3);
  });
});

it('covers three map widths when the first pane starts exactly at zero', () => {
  const mesh = new SensorFovMesh(defaultSensor);
  const surface = vi.fn();
  const layer = { surface } as unknown as SurfaceLayer;
  camera().flatMapPanX = 1.5 * MAP_WIDTH;
  mesh['drawSurface_'](layer, [1, 0, 0], true, true);
  const shape = surface.mock.calls[0][0];
  expect(shape.vertices[0]).toBe(0);
  expect(shape.vertices[3]).toBeCloseTo(3 * MAP_WIDTH, 1);
  const version = shape.version;
  mesh['drawSurface_'](layer, [1, 0, 0], true, true);
  expect(shape.version).toBe(version);
  camera().flatMapPanX = 0;
  mesh['drawSurface_'](layer, [1, 0, 0], true, true);
  expect(shape.version).toBe(version + 1);
  expect(shape.vertices[0]).toBeCloseTo(-1.5 * MAP_WIDTH, 1);
});
