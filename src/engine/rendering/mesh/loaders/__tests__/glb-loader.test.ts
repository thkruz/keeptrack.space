import { SurfaceClass } from '@app/engine/rendering/mesh/surface-class';
import { vi } from 'vitest';
import { computeMeshBounds } from '../../mesh-bounds';
import { GLB_VERTEX_FLOATS } from '../../mesh-layout';
import { GLBLoader } from '../glb-loader';
import { parseGlb } from '../glb-parser';
import { GlbWorkerClient } from '../glb-worker-client';

function fixture(options: { count?: number; transform?: boolean; normalized?: boolean } = {}) {
  const count = options.count ?? 3;
  const bin = new ArrayBuffer(count * 16 + 12);
  const data = new DataView(bin);

  for (let i = 0; i < count; i++) {
    data.setFloat32(i * 16, i === 1 ? 2 : 0, true);
    data.setFloat32(i * 16 + 4, i === 2 ? 3 : 0, true);
    data.setInt8(i * 16 + 14, 127);
  }
  [0, 1, count - 1].forEach((v, i) => {
    data.setUint32(count * 16 + i * 4, v, true);
  });
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: options.transform
      ? [
          { translation: [100, 200, 300], children: [1] },
          { mesh: 0, scale: [-2, 3, 1] },
        ]
      : [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, ...(options.normalized ? { NORMAL: 1 } : {}) }, indices: 2, material: 0 }] }],
    materials: [
      {
        pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 0.6, 1] },
        extras: { keeptrackPhong: { ambient: [1, 1, 1], diffuse: [0.2, 0.4, 0.6], specular: [0.5, 0.5, 0.5], shininess: 250 } },
      },
    ],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: count * 16, byteStride: 16 },
      { buffer: 0, byteOffset: count * 16, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, byteOffset: 0, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 0, byteOffset: 12, componentType: 5120, normalized: true, count, type: 'VEC3' },
      { bufferView: 1, componentType: 5125, count: 3, type: 'SCALAR' },
    ],
  };

  return { doc, bin };
}

function encode(doc: unknown, bin: ArrayBuffer): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const buffer = new ArrayBuffer(28 + jsonLength + bin.byteLength);
  const v = new DataView(buffer);

  [0x46546c67, 2, buffer.byteLength, jsonLength, 0x4e4f534a].forEach((n, i) => {
    v.setUint32(i * 4, n, true);
  });
  new Uint8Array(buffer, 20, jsonLength).fill(32);
  new Uint8Array(buffer, 20, json.length).set(json);
  v.setUint32(20 + jsonLength, bin.byteLength, true);
  v.setUint32(24 + jsonLength, 0x004e4942, true);
  new Uint8Array(buffer, 28 + jsonLength).set(new Uint8Array(bin));

  return buffer;
}

describe('static GLB loading', () => {
  it('preserves PBR factors and draw ranges instead of flattening material identity', () => {
    const { doc, bin } = fixture();
    const material = { pbrMetallicRoughness: { baseColorFactor: [0.4, 0.5, 0.6, 1], metallicFactor: 0.9, roughnessFactor: 0.25 }, doubleSided: true };
    const result = parseGlb(encode({ ...doc, materials: [material] }, bin));
    expect(result.pbr?.groups).toEqual([
      {
        start: 0,
        count: 3,
        material: { metallic: 0.9, roughness: 0.25, normalScale: 1, occlusionStrength: 1, doubleSided: true, maps: [-1, -1, -1, -1], surface: SurfaceClass.METAL, uvMetres: 0 },
      },
    ]);
    expect(result.vertices[9]).toBeCloseTo(0.4);
  });

  it.each([
    ['across the panel', [2, 2, 1], 2],
    ['along its normal, which changes no surface size', [1, 1, 100], 1],
  ])('measures texture scale with a node stretched %s', (_, scale, metres) => {
    const { doc, bin } = fixture();
    const node = { mesh: 0, scale };
    const uvs = { bufferView: 0, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC2' };
    const primitive = { attributes: { POSITION: 0, TEXCOORD_0: 3 }, indices: 2, material: 0 };
    const materials = [{ name: 'SolarCells', pbrMetallicRoughness: { metallicFactor: 0.1, roughnessFactor: 0.4 } }];
    const model = { ...doc, nodes: [node], meshes: [{ primitives: [primitive] }], materials, accessors: [...doc.accessors, uvs] };

    expect(parseGlb(encode(model, bin)).pbr?.groups[0].material.uvMetres).toBeCloseTo(metres, 6);
  });

  it('rejects invalid PBR factors and texture references', () => {
    const { doc, bin } = fixture();
    expect(() => parseGlb(encode({ ...doc, materials: [{ pbrMetallicRoughness: { metallicFactor: 2 } }] }, bin))).toThrow(/PBR factors/u);
    expect(() => parseGlb(encode({ ...doc, materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }] }, bin))).toThrow(/texture UV/u);
  });

  beforeEach(() => {
    vi.spyOn(GlbWorkerClient.prototype, 'decode').mockImplementation((data) => {
      const mesh = parseGlb(data);

      return Promise.resolve({ ...mesh, bounds: computeMeshBounds(mesh.positions, 1) });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('decodes interleaved normalized attributes, hierarchy, mirrored winding and metre units', () => {
    const { doc, bin } = fixture({ transform: true, normalized: true });
    const result = parseGlb(encode(doc, bin));

    expect(Array.from(result.positions.slice(0, 3))).toEqual([expect.closeTo(0.1), expect.closeTo(0.2), expect.closeTo(0.3)]);
    expect(result.positions[3]).toBeCloseTo(0.096);
    expect(result.positions[7]).toBeCloseTo(0.209);
    expect(Array.from(result.indices)).toEqual([0, 2, 1]);
    expect(Array.from(result.normals.slice(0, 3))).toEqual([expect.closeTo(0), expect.closeTo(0), expect.closeTo(1)]);
    expect(result.vertices[17]).toBe(250);
    expect(result.vertices[9]).toBeCloseTo(0.2);
  });

  it('combines material primitives and supplies normals when absent', () => {
    const { doc, bin } = fixture();

    doc.meshes[0].primitives.push({ ...doc.meshes[0].primitives[0] });
    const result = parseGlb(encode(doc, bin));

    expect(result.vertices.length).toBe(6 * GLB_VERTEX_FLOATS);
    expect(Array.from(result.indices)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(result.normals[2]).toBe(1);
  });

  it('preserves indices above 65535', () => {
    const { doc, bin } = fixture({ count: 65537, normalized: true });
    const result = parseGlb(encode(doc, bin));

    expect(result.indices).toBeInstanceOf(Uint32Array);
    expect(result.indices[2]).toBe(65536);
  });

  it('rejects truncated chunks, out-of-range accessors, indices, required extensions and cycles', () => {
    const { doc, bin } = fixture();
    const good = encode(doc, bin);

    expect(() => parseGlb(good.slice(0, -4))).toThrow(/length/u);
    expect(() => parseGlb(encode({ ...doc, extensionsRequired: ['EXT_meshopt_compression'] }, bin))).toThrow(/extensions/u);
    expect(() => parseGlb(encode({ ...doc, nodes: [{ children: [0] }] }, bin))).toThrow(/cyclic/u);
    doc.accessors[0].count = 999999;
    expect(() => parseGlb(encode(doc, bin))).toThrow(/bounds/u);
    doc.accessors[0].count = 3;
    new DataView(bin).setUint32(3 * 16, 100, true);
    expect(() => parseGlb(encode(doc, bin))).toThrow(/indices/u);
  });

  it('uploads the binary buffers and returns renderer-owned layout/bounds', async () => {
    const { doc, bin } = fixture();
    const gl = {
      getExtension: vi.fn(() => null),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      ARRAY_BUFFER: 1,
      ELEMENT_ARRAY_BUFFER: 2,
      STATIC_DRAW: 3,
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => encode(doc, bin) }));
    const model = await new GLBLoader().load('test', '/test.glb', gl as unknown as WebGLRenderingContext);

    expect(model.mesh).toBeUndefined();
    expect(model.buffers?.indexCount).toBe(3);
    expect(model.bounds?.max[0]).toBeCloseTo(0.002);
    expect(gl.bufferData).toHaveBeenCalledTimes(2);
    gl.bufferData.mockImplementation(() => {
      throw new Error('upload failed');
    });
    await expect(new GLBLoader().load('test', '/test.glb', gl as unknown as WebGLRenderingContext)).rejects.toThrow('upload failed');
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
  });

  it('propagates HTTP failures to the fallback registry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    await expect(new GLBLoader().load('test', '/test.glb', {} as WebGLRenderingContext)).rejects.toThrow('404');
  });
});
