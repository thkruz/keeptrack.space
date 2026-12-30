import { settingsManager } from '@app/engine/core/engine-settings';
import { GLB_VERTEX_FLOATS, GLB_VERTEX_LAYOUT } from '@app/engine/rendering/mesh/mesh-layout';
import type { MeshModel } from '@app/engine/rendering/mesh-manager';
import type { DepthNodes } from '@app/engine/rendering/three/depth-nodes';
import { ModelLayer } from '@app/engine/rendering/three/model-layer';
import type { ModelMaterials } from '@app/engine/rendering/three/model-materials';
import type { ModelFrame, ModelPass } from '@app/engine/rendering/three/model-types';
import type { ThreeView } from '@app/engine/rendering/three/three-host';
import { mat3, mat4 } from 'gl-matrix';
import { float } from 'three/tsl';
import * as THREE from 'three/webgpu';

const material = (doubleSided: boolean) => ({ maps: [0, -1, -1, -1], metallic: 0.2, roughness: 0.6, normalScale: 1, occlusionStrength: 1, doubleSided, surface: 0 });
const model = (materials: (object | null)[]): MeshModel =>
  ({
    name: 'test',
    bounds: { radius: 5, center: [0, 0, 0] },
    layout: GLB_VERTEX_LAYOUT,
    geometry: { vertices: new Float32Array(3 * GLB_VERTEX_FLOATS), indices: new Uint32Array([0, 1, 2, 0, 1, 2]) },
    pbr: { groups: materials.map((m, i) => ({ start: i * 3, count: 3, material: m })), textures: [new THREE.Texture()] },
  }) as unknown as MeshModel;
const view = { view: mat4.create() } as unknown as ThreeView;
const detail = new THREE.DataArrayTexture();
const atlas = new THREE.Texture();
const lit = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const flag = { atlas, cell: [0, 0.5, 0.25, 0.5], center: [0, 0, 1], direction: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1], halfSize: 2, alpha: 0.9 };
/** The shadow effect of the host, which the tests move along by hand */
const shadows = () => ({
  update: vi.fn(),
  isDue: false,
  lightPicture: new THREE.DepthTexture(4, 4),
  ambientPicture: new THREE.DepthTexture(4, 4),
  hasLight: true,
  hasAmbient: false,
  lightAxes: lit,
});
const frame = (of: MeshModel, change: Partial<ModelFrame> = {}): ModelFrame =>
  ({
    model: of,
    matrix: mat4.fromTranslation(mat4.create(), [7000, 0, 0]),
    normalMatrix: mat3.create(),
    sun: [0, 3, 0],
    inSun: 1.5,
    earthshine: { direction: [0, 0, 0], color: [1, 1, 1], strength: 0 },
    earthModel: [0, 0, -1],
    shadowQuality: 'high',
    sunModel: [0, 0, 1],
    flag: null,
    detail,
    hasDetail: true,
    ...change,
  }) as unknown as ModelFrame;

describe.each([true, false])('ModelLayer, WebGPU %s', (isWebGpu) => {
  let compiles: { object: THREE.Object3D; done: () => void; fail: (e: Error) => void }[];
  const render = vi.fn();
  const remove = vi.fn();
  let layer: ModelLayer;
  let effect: ReturnType<typeof shadows> | null;
  const run = vi.fn();
  const hasFailed = vi.fn();
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const warmUp = async (f: ModelFrame, pass: ModelPass = 'canvas') => {
    for (let i = 0; i < 9 && !layer.draw(f, view, pass); i++) {
      compiles.at(-1)?.done();
      await settle();
    }
  };

  beforeEach(() => {
    compiles = [];
    render.mockClear();
    effect = shadows();
    remove.mockClear();
    hasFailed.mockReturnValue(false);
    run.mockReset().mockReturnValue(true);
    layer = new ModelLayer({
      isWebGpu,
      depth: { logDepth: () => float(0.5) } as unknown as DepthNodes,
      render,
      effects: { run, hasFailed, get: () => effect as never, remove },
      compile: (object) =>
        new Promise<void>((done, fail) => {
          compiles.push({ object, done, fail });
        }),
    });
  });

  it('skips drawing until the shader is ready', async () => {
    const f = frame(model([material(false)]));

    expect(layer.draw(f, view)).toBe(false);
    expect(layer.draw(f, view)).toBe(false);
    expect(compiles).toHaveLength(1);
    expect(render).not.toHaveBeenCalled();

    await warmUp(f);
    expect(layer.draw(f, view)).toBe(true);
    expect(render).toHaveBeenCalled();
  });

  it('never tries again after a shader error', async () => {
    const f = frame(model([material(false)]));

    layer.draw(f, view);
    compiles[0].fail(new Error('no'));
    await settle();

    run.mockClear();
    effect.update.mockClear();
    expect(layer.draw(f, view)).toBe(false);
    expect(compiles).toHaveLength(1);
    // The shadows that nobody shows any more
    expect(remove).toHaveBeenCalledWith(layer);
    expect(run).not.toHaveBeenCalled();
    expect(effect.update).not.toHaveBeenCalled();
  });

  it('uses the light floor of the settings, from 0 to 1', async () => {
    const f = frame(model([material(false)]));
    const floor = () => (layer as unknown as { materials_: ModelMaterials }).materials_.uniforms.lightFloor.value;

    await warmUp(f);
    expect(floor()).toBe(0.1);
    settingsManager.meshLightFloor = 0.4;
    layer.draw(f, view);
    expect(floor()).toBe(0.4);
    settingsManager.meshLightFloor = 7;
    layer.draw(f, view);
    expect(floor()).toBe(1);
    settingsManager.meshLightFloor = 0.1;
  });

  it('refuses models without vertices', () => {
    const obj = model([material(false)]);

    obj.geometry!.vertices = undefined;

    expect(layer.draw(frame(obj), view)).toBe(false);
    expect(compiles).toHaveLength(0);
  });

  it.each([
    ['without PBR materials', { ...model([]), pbr: undefined }],
    ['with a part without PBR values', model([null])],
  ])('draws a model %s with both sides', async (_name, of) => {
    await warmUp(frame(of as MeshModel));
    const mesh = (render.mock.lastCall![0] as THREE.Scene).children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>;

    expect(mesh.material.map(({ side }) => side)).toEqual([THREE.DoubleSide]);
    expect(mesh.geometry.groups[0].count).toBeGreaterThan(0);
  });

  it('skips drawing until the shadow effect can run', () => {
    effect = null;
    run.mockReturnValue(false);

    expect(layer.draw(frame(model([material(false)])), view)).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(compiles).toHaveLength(0);
  });

  it('keeps the model and its depth visible if shadow rendering fails permanently', async () => {
    const f = frame(model([material(false)]));
    await warmUp(f);
    render.mockClear();
    effect = null;
    hasFailed.mockReturnValue(true);
    run.mockReturnValue(false);
    await warmUp(f);
    await warmUp(f, 'depth');
    expect(render).toHaveBeenCalledTimes(2);
    const materials = (layer as unknown as { materials_: ModelMaterials }).materials_;
    expect(materials.shadows.uniforms.isSunOn.value).toBe(0);
    expect(materials.shadows.uniforms.isAmbientOn.value).toBe(0);
  });

  it('runs the shadow effect only when it has something to draw', () => {
    const f = frame(model([material(false)]));

    layer.draw(f, view);
    expect(run).not.toHaveBeenCalled();
    effect!.isDue = true;
    layer.draw(f, view);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('prepares each pass by itself, and repeats only a drawn model for its depth', async () => {
    const f = frame(model([material(false)]));

    expect(layer.draw(f, view, 'depth')).toBe(false);
    expect(compiles).toHaveLength(0);

    await warmUp(f);
    await warmUp(f, 'scenery');
    await warmUp(f, 'depth');
    expect(compiles).toHaveLength(3);
    const drawn = (render.mock.lastCall![0] as THREE.Scene).children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>;

    expect(drawn.material.map(({ colorWrite }) => colorWrite)).toEqual([false]);
    expect(drawn.matrixWorld.elements[12]).toBe(7000);
  });

  it('hands the flag to the shader only while there is one', async () => {
    const f = frame(model([material(false)]), { flag } as unknown as Partial<ModelFrame>);

    await warmUp(f);
    const { uniforms } = (layer as unknown as { materials_: ModelMaterials }).materials_;

    expect(uniforms.isFlagOn.value).toBe(1);
    expect(uniforms.flagHalfSize.value).toBe(2);
    expect(uniforms.flagCell.value.toArray()).toEqual(flag.cell);
    layer.draw(frame(f.model), view);
    expect(uniforms.isFlagOn.value).toBe(0);
    expect(compiles).toHaveLength(1);
  });

  it('draws each part with its own material, and hands over the values of the frame', async () => {
    const f = frame(model([material(false), material(true)]));

    await warmUp(f);
    const mesh = (render.mock.lastCall![0] as THREE.Scene).children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>;

    expect(mesh.geometry.groups).toEqual([
      { start: 0, count: 3, materialIndex: 0 },
      { start: 3, count: 3, materialIndex: 1 },
    ]);
    expect(mesh.material.map(({ side }) => side)).toEqual([THREE.FrontSide, THREE.DoubleSide]);
    expect(mesh.matrixWorld.elements[12]).toBe(7000);
    expect(mesh.material[0].userData.surface.w).toBe(1);

    layer.draw(frame(f.model, { hasDetail: false }), view);
    expect(mesh.material[0].userData.surface.w).toBe(0);
  });

  it('prepares the shaders before there is a model, and keeps them for the models that come', async () => {
    const { earthshine } = frame(model([]));
    const ahead = { earthshine, shadowQuality: 'high' as const, detail, hasDetail: false };
    const prepareAll = async () => {
      for (let i = 0; i < 12; i++) {
        layer.prepareAhead(ahead, view, 'scenery');
        layer.prepareAhead(ahead, view, 'depth');
        compiles.at(-1)?.done();
        await settle();
      }
    };

    await prepareAll();
    const standIn = compiles[0].object as THREE.Mesh;
    const count = compiles.length;
    const freed = vi.fn();

    expect(count).toBeGreaterThan(1);
    expect(render).not.toHaveBeenCalled();
    for (const { object } of compiles) {
      for (const used of [(object as THREE.Mesh).material].flat()) {
        used.addEventListener('dispose', freed);
      }
    }
    standIn.geometry.addEventListener('dispose', freed);
    await prepareAll();
    expect(compiles).toHaveLength(count);

    const f = frame(model([material(false), material(true)]));

    await warmUp(f, 'scenery');
    expect(layer.draw(f, view, 'scenery')).toBe(true);
    expect(freed).not.toHaveBeenCalled();
    // Of the model in the picture nothing changes.
    render.mockClear();
    layer.prepareAhead(ahead, view, 'canvas');
    expect(layer.draw(f, view, 'scenery')).toBe(true);
  });

  it('reads the missing maps of a part as real maps are read, so that all parts share a shader', () => {
    layer.draw(frame(model([material(false)])), view);
    const part = (layer.scene.children[0] as THREE.Mesh<THREE.BufferGeometry, ModelMaterials[] & Record<string, THREE.Texture>[]>).material[0] as unknown as Record<
      string,
      THREE.Texture
    >;

    expect(part.modelNormal).toMatchObject({ minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  });

  it('frees the parts of the model before it', async () => {
    await warmUp(frame(model([material(false)])));
    const old = (render.mock.lastCall![0] as THREE.Scene).children[0] as THREE.Mesh;
    const freed = vi.fn();

    old.geometry.addEventListener('dispose', freed);
    await warmUp(frame(model([material(false)])));

    expect(freed).toHaveBeenCalledTimes(1);
    expect((render.mock.lastCall![0] as THREE.Scene).children).toHaveLength(1);
    // On WebGL2 the second model has nothing new to prepare.
    expect(compiles).toHaveLength(isWebGpu ? 2 : 1);
  });
});
