/* eslint-disable dot-notation */
import { Degrees, FieldOfView, Kilometers } from '@ootk/src/main';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { FieldOfViewMesh } from '../field-of-view-mesh';

const CAP_VERTS = (128 + 1) * (16 + 1);
const WALL_VERTS = (128 + 1) * (8 + 1);
const VERTS_PER_FACE = 2 * CAP_VERTS + WALL_VERTS;
const INDICES_PER_FACE = 2 * 128 * 16 * 6 + 128 * 8 * 6;

const makeFov = (boresightEl = 60) =>
  new FieldOfView({
    boresightAz: 0 as Degrees,
    boresightEl: boresightEl as Degrees,
    halfAngle: 10 as Degrees,
    minRange: 100 as Kilometers,
    maxRange: 1000 as Kilometers,
  });

const makeMesh = (fovs: FieldOfView[] | undefined) => {
  const sensor = Object.assign(Object.create(Object.getPrototypeOf(defaultSensor)), defaultSensor, {
    getFaceFovs: () => fovs,
  });

  return new FieldOfViewMesh(sensor);
};

describe('FieldOfViewMesh geometry', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('falls back to the legacy box geometry when the sensor has no explicit FOV', () => {
    const mesh = makeMesh(undefined);

    mesh.initGeometry_();

    expect(mesh['vertices_'].length).toBeGreaterThan(0);
    expect(mesh['vertices_'].length).not.toBe(VERTS_PER_FACE * 3);
  });

  it('falls back to the legacy box geometry for an empty FOV list', () => {
    const mesh = makeMesh([]);

    mesh.initGeometry_();

    expect(mesh['vertices_'].length).not.toBe(VERTS_PER_FACE * 3);
  });

  it('builds two caps and a side wall for one face, and draws the full volume for the bottom sheet', () => {
    const mesh = makeMesh([makeFov()]);

    mesh.initGeometry_();

    expect(mesh['vertices_']).toHaveLength(VERTS_PER_FACE * 3);
    expect(mesh['indices_']).toHaveLength(INDICES_PER_FACE);
    expect(mesh['indiciesBottom_']).toEqual(mesh['indices_']);
    expect(Math.max(...mesh['indices_'])).toBe(VERTS_PER_FACE - 1);
  });

  it('repeats the geometry for each face of a multi-face sensor, offsetting the indices', () => {
    const mesh = makeMesh([makeFov(60), makeFov(30)]);

    mesh.initGeometry_();

    expect(mesh['vertices_']).toHaveLength(2 * VERTS_PER_FACE * 3);
    expect(mesh['indices_']).toHaveLength(2 * INDICES_PER_FACE);
    expect(Math.max(...mesh['indices_'])).toBe(2 * VERTS_PER_FACE - 1);
  });

  it('winds the inner cap opposite to the outer cap', () => {
    const mesh = makeMesh([makeFov()]);

    mesh.initGeometry_();
    const idx = mesh['indices_'];
    const innerStart = CAP_VERTS;

    // Outer cap first quad: (a, b, a+1, b, b+1, a+1); inner cap first quad: (a, a+1, b, b, a+1, b+1).
    expect(Array.from(idx.slice(0, 6))).toEqual([0, 17, 1, 17, 18, 1]);
    expect(Array.from(idx.slice(128 * 16 * 6, 128 * 16 * 6 + 6))).toEqual([innerStart, innerStart + 1, innerStart + 17, innerStart + 17, innerStart + 1, innerStart + 18]);
  });

  it('spans minRange to maxRange along each wall column', () => {
    const mesh = makeMesh([makeFov()]);

    mesh.initGeometry_();
    const v = mesh['vertices_'];
    const first = 2 * CAP_VERTS * 3;
    const last = first + 8 * 3;

    // Same azimuth/elevation direction, so the separation is exactly the range span.
    expect(Math.hypot(v[last] - v[first], v[last + 1] - v[first + 1], v[last + 2] - v[first + 2])).toBeCloseTo(900, 0);
  });
});
