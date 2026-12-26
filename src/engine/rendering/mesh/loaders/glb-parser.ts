import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import { GLB_VERTEX_FLOATS } from '../mesh-layout';
import type { PbrGroup, PbrSource, PbrTexture, TextureInfo } from '../pbr-material';
import { classifySurface } from '../surface-class';
import { decodeMeshoptViews, type MeshoptDecode, type MeshoptView } from './meshopt-views';

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
  sparse?: unknown;
}
interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
  targets?: unknown;
}
interface Node {
  mesh?: number;
  skin?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface GlbMaterial {
  name?: string;
  pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: TextureInfo; metallicRoughnessTexture?: TextureInfo; metallicFactor?: number; roughnessFactor?: number };
  normalTexture?: TextureInfo;
  occlusionTexture?: TextureInfo;
  emissiveTexture?: unknown;
  emissiveFactor?: number[];
  alphaMode?: string;
  doubleSided?: boolean;
  extras?: { keeptrackPhong?: { ambient: number[]; diffuse: number[]; specular: number[]; shininess: number } };
}
interface Document {
  asset: { version: string };
  extensionsRequired?: string[];
  animations?: unknown[];
  buffers: { byteLength: number; uri?: string }[];
  bufferViews: MeshoptView[];
  accessors: Accessor[];
  meshes: { primitives: Primitive[] }[];
  nodes?: Node[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
  materials?: GlbMaterial[];
  images?: { bufferView: number; mimeType: string; uri?: string }[];
  textures?: { source?: number; sampler?: number; extensions?: { KHR_texture_basisu?: { source: number } } }[];
  samplers?: { wrapS?: number; wrapT?: number; minFilter?: number; magFilter?: number }[];
}
/** Metres per texture-coordinate unit, averaged over the triangles. */
const uvScale = (pos: Float64Array, uv: Float64Array, indices: Float64Array, world: mat4): number => {
  let area = 0;
  let uvArea = 0;

  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    // Edges are measured after the node transform, which can stretch each axis differently.
    const edge = (to: number): number[] => {
      const [x, y, z] = [0, 1, 2].map((k) => pos[to * 3 + k] - pos[a * 3 + k]);

      return [0, 1, 2].map((k) => world[k] * x + world[k + 4] * y + world[k + 8] * z);
    };
    const [ux, uy, uz] = edge(b);
    const [vx, vy, vz] = edge(c);

    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    uvArea += Math.abs((uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b * 2 + 1] - uv[a * 2 + 1]));
  }
  const scale = Math.sqrt(area / uvArea);

  return Number.isFinite(scale) ? scale : 0;
};

export interface ParsedGlb {
  vertices: Float32Array;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  pbr?: PbrSource;
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Unsupported or invalid GLB: ${message}`);
  }
}

function finiteVector(values: number[], length: number): number[] {
  check(values.length === length && values.every(Number.isFinite), 'non-finite or malformed vector');

  return values;
}

/** Static GLB 2.0 subset. Unsupported features fail explicitly so the registry can use OBJ. */
export function parseGlb(data: ArrayBuffer, decodeMeshopt?: MeshoptDecode): ParsedGlb {
  check(data.byteLength >= 20 && data.byteLength <= 128 * 1024 * 1024, 'file size');
  const header = new DataView(data);

  check(header.getUint32(0, true) === 0x46546c67 && header.getUint32(4, true) === 2, 'header/version');
  check(header.getUint32(8, true) === data.byteLength, 'declared file length');
  let doc: Document | undefined;
  let binary: DataView | undefined;

  for (let offset = 12; offset < data.byteLength; ) {
    check(offset + 8 <= data.byteLength, 'chunk header');
    const length = header.getUint32(offset, true);
    const type = header.getUint32(offset + 4, true);

    check(length % 4 === 0 && offset + 8 + length <= data.byteLength, 'chunk bounds/alignment');
    check(offset !== 12 || type === 0x4e4f534a, 'first chunk must be JSON');
    if (type === 0x4e4f534a) {
      check(!doc, 'duplicate JSON chunk');
      doc = JSON.parse(new TextDecoder().decode(new Uint8Array(data, offset + 8, length))) as Document;
    } else if (type === 0x004e4942) {
      check(!binary, 'duplicate binary chunk');
      binary = new DataView(data, offset + 8, length);
    }
    offset += 8 + length;
  }
  check(doc?.asset?.version === '2.0' && binary, 'GLB 2.0 JSON and binary required');
  check(
    !doc.extensionsRequired?.some((ext) => ext !== 'KHR_mesh_quantization' && ext !== 'KHR_texture_basisu' && !(ext === 'EXT_meshopt_compression' && decodeMeshopt)),
    'required extensions'
  );
  check(!doc.animations?.length, 'animated models');
  check(
    doc.buffers?.length >= 1 && !doc.buffers.some((b) => b.uri || !Number.isSafeInteger(b.byteLength) || b.byteLength < 0) && doc.buffers[0].byteLength <= binary.byteLength,
    'embedded buffer'
  );
  const document = doc;
  const decodedViews = decodeMeshoptViews(doc.bufferViews, doc.buffers, binary, decodeMeshopt);
  const cache = new Map<number, Float64Array>();
  const sizes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const widths: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const read = (id: number, expectedType: string): Float64Array => {
    const a = document.accessors?.[id];

    check(a && a.type === expectedType && !a.sparse && a.bufferView !== undefined, 'accessor type/sparse/bufferView');
    if (cache.has(id)) {
      return cache.get(id)!;
    }
    const view = document.bufferViews?.[a.bufferView];
    const decoded = decodedViews.get(a.bufferView);
    const bin = decoded ?? binary;
    const size = sizes[a.componentType];
    const width = widths[a.type];
    const stride = view?.byteStride ?? size * width;
    const start = (decoded ? 0 : (view?.byteOffset ?? 0)) + (a.byteOffset ?? 0);
    const end = (a.byteOffset ?? 0) + Math.max(0, a.count - 1) * stride + size * width;

    check(view && (view.buffer === 0 || decoded) && size && width, 'buffer view/component type');
    check(Number.isSafeInteger(a.count) && a.count > 0 && a.count <= 5_000_000, 'accessor count');
    check(Number.isSafeInteger(start) && start >= 0 && start % size === 0 && stride >= size * width && stride % size === 0, 'accessor alignment');
    check((a.byteOffset ?? 0) >= 0 && end <= view.byteLength && start + end - (a.byteOffset ?? 0) <= bin.byteLength, 'accessor bounds');
    const values = new Float64Array(a.count * width);

    for (let i = 0; i < a.count; i++) {
      for (let j = 0; j < width; j++) {
        const p = start + i * stride + j * size;
        let value: number;

        switch (a.componentType) {
          case 5120:
            value = bin.getInt8(p);
            break;
          case 5121:
            value = bin.getUint8(p);
            break;
          case 5122:
            value = bin.getInt16(p, true);
            break;
          case 5123:
            value = bin.getUint16(p, true);
            break;
          case 5125:
            value = bin.getUint32(p, true);
            break;
          default:
            value = bin.getFloat32(p, true);
        }
        if (a.normalized && a.componentType !== 5126) {
          const signed = a.componentType === 5120 || a.componentType === 5122;

          value = Math.max(signed ? -1 : 0, value / (2 ** (8 * size - (signed ? 1 : 0)) - 1));
        }
        check(Number.isFinite(value), 'non-finite attribute');
        values[i * width + j] = value;
      }
    }
    cache.set(id, values);

    return values;
  };

  const chunks: { vertices: Float32Array; indices: Uint32Array; count: number }[] = [];
  const groups: PbrGroup[] = [];
  let totalVertices = 0;
  let totalIndices = 0;
  const addPrimitive = (p: Primitive, world: mat4): void => {
    check((p.mode ?? 4) === 4 && !p.targets, 'only static triangles are supported');
    const pos = read(p.attributes.POSITION, 'VEC3');
    const count = pos.length / 3;
    const nor = p.attributes.NORMAL === undefined ? undefined : read(p.attributes.NORMAL, 'VEC3');
    const uv = p.attributes.TEXCOORD_0 === undefined ? undefined : read(p.attributes.TEXCOORD_0, 'VEC2');
    const colorId = p.attributes.COLOR_0;
    const colorWidth = colorId === undefined ? 0 : widths[document.accessors[colorId]?.type];
    const color = colorId === undefined ? undefined : read(colorId, colorWidth === 3 ? 'VEC3' : 'VEC4');

    check(!nor || nor.length === count * 3, 'normal count');
    check(!uv || uv.length === count * 2, 'UV count');
    check(!color || color.length === count * colorWidth, 'color count');
    if (p.indices !== undefined) {
      const a = document.accessors[p.indices];

      check(a && [5121, 5123, 5125].includes(a.componentType) && !a.normalized, 'unsigned indices required');
    }
    const rawIndices = p.indices === undefined ? Float64Array.from({ length: count }, (_, i) => i) : read(p.indices, 'SCALAR');

    check(rawIndices.length % 3 === 0 && rawIndices.every((i) => Number.isInteger(i) && i >= 0 && i < count), 'triangle indices');
    const material = p.material === undefined ? {} : document.materials?.[p.material];

    check(material, 'material index');
    const pbr = material.pbrMetallicRoughness ?? {};

    check(!material.emissiveTexture, 'emissive texture');
    check((material.alphaMode ?? 'OPAQUE') === 'OPAQUE' && !material.emissiveFactor?.some((v) => v !== 0), 'transparent/emissive materials');
    const legacy = material.extras?.keeptrackPhong;
    const baseColor = finiteVector(pbr.baseColorFactor ?? [1, 1, 1, 1], 4);
    const diffuse = finiteVector(legacy?.diffuse ?? baseColor.slice(0, 3), 3);
    const ambient = finiteVector(legacy?.ambient ?? [1, 1, 1], 3);
    const metallic = pbr.metallicFactor ?? 1;
    const roughness = pbr.roughnessFactor ?? 1;
    check(
      [metallic, roughness, ...baseColor].every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
      'PBR factors'
    );
    const maps = [pbr.baseColorTexture, pbr.metallicRoughnessTexture, material.normalTexture, material.occlusionTexture].map((info) => {
      if (!info) {
        return -1;
      }
      check(uv && (info.texCoord ?? 0) === 0 && !Object.keys(info.extensions ?? {}).length, 'texture UV set/transform');
      check(Number.isInteger(info.index) && info.index >= 0 && document.textures?.[info.index], 'texture index');
      return info.index;
    });
    check(!legacy || maps.every((i) => i === -1), 'legacy textured material');
    const normalScale = material.normalTexture?.scale ?? 1;
    const occlusionStrength = material.occlusionTexture?.strength ?? 1;
    check(Number.isFinite(normalScale) && Number.isFinite(occlusionStrength) && occlusionStrength >= 0 && occlusionStrength <= 1, 'normal/occlusion factors');
    groups.push({
      start: totalIndices,
      count: rawIndices.length,
      material: legacy
        ? null
        : {
            metallic,
            roughness,
            maps,
            normalScale,
            occlusionStrength,
            doubleSided: material.doubleSided ?? false,
            surface: classifySurface({ name: material.name, metallic, roughness, baseColor }),
            uvMetres: uv ? uvScale(pos, uv, rawIndices, world) : 0,
          },
    });
    const specular = finiteVector(legacy?.specular ?? diffuse.map((c) => 0.04 * (1 - metallic) + c * metallic), 3);
    const shininess = legacy?.shininess ?? Math.min(1000, Math.max(0, 2 / Math.max(0.001, roughness ** 4) - 2));

    check(Number.isFinite(shininess), 'shininess');
    const normalMatrix = mat3.normalFromMat4(mat3.create(), world);

    check(normalMatrix, 'singular node transform');
    const vertices = new Float32Array(count * GLB_VERTEX_FLOATS);
    const point = vec3.create();
    const normal = vec3.create();
    const generated = nor ? undefined : new Float32Array(count * 3);

    if (generated) {
      const a = vec3.create();
      const b = vec3.create();

      for (let i = 0; i < rawIndices.length; i += 3) {
        const [ia, ib, ic] = [rawIndices[i], rawIndices[i + 1], rawIndices[i + 2]].map((v) => v * 3);

        vec3.set(a, pos[ib] - pos[ia], pos[ib + 1] - pos[ia + 1], pos[ib + 2] - pos[ia + 2]);
        vec3.set(b, pos[ic] - pos[ia], pos[ic + 1] - pos[ia + 1], pos[ic + 2] - pos[ia + 2]);
        vec3.cross(a, a, b);
        for (const index of [ia, ib, ic]) {
          for (let j = 0; j < 3; j++) {
            generated[index + j] += a[j];
          }
        }
      }
    }
    const normals = nor ?? generated!;

    for (let i = 0; i < count; i++) {
      const offset = i * GLB_VERTEX_FLOATS;

      vec3.set(point, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      vec3.transformMat4(point, point, world);
      vec3.set(normal, normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
      vec3.transformMat3(normal, normal, normalMatrix);
      vec3.normalize(normal, normal);
      vertices.set([point[0] * 0.001, point[1] * 0.001, point[2] * 0.001], offset);
      vertices.set(normal, offset + 3);
      vertices.set(ambient, offset + 6);
      vertices.set(
        diffuse.map((c, j) => c * (color?.[i * colorWidth + j] ?? 1)),
        offset + 9
      );
      vertices.set(uv ? [uv[i * 2], uv[i * 2 + 1]] : [0, 0], offset + 12);
      vertices.set(specular, offset + 14);
      vertices[offset + 17] = shininess;
    }
    const indices = Uint32Array.from(rawIndices, (i) => i + totalVertices);

    if (mat4.determinant(world) < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      }
    }
    totalVertices += count;
    totalIndices += indices.length;
    check(totalVertices <= 5_000_000, 'combined vertex limit');
    chunks.push({ vertices, indices, count });
  };
  const active = new Set<number>();
  const visit = (id: number, parent: mat4): void => {
    check(!active.has(id) && active.size < 128, 'cyclic/deep node hierarchy');
    const node = document.nodes?.[id];

    check(node && node.skin === undefined, 'node/skinning');
    active.add(id);
    const local = node.matrix
      ? mat4.clone(finiteVector(node.matrix, 16) as mat4)
      : mat4.fromRotationTranslationScale(
          mat4.create(),
          finiteVector(node.rotation ?? [0, 0, 0, 1], 4) as quat,
          finiteVector(node.translation ?? [0, 0, 0], 3) as vec3,
          finiteVector(node.scale ?? [1, 1, 1], 3) as vec3
        );
    const world = mat4.multiply(mat4.create(), parent, local);

    if (node.mesh !== undefined) {
      const mesh = document.meshes?.[node.mesh];

      check(mesh, 'mesh index');
      for (const primitive of mesh.primitives) {
        addPrimitive(primitive, world);
      }
    }
    for (const child of node.children ?? []) {
      visit(child, world);
    }
    active.delete(id);
  };
  const scene = document.scenes?.[document.scene ?? 0];

  check(scene, 'default scene');
  for (const node of scene.nodes ?? []) {
    visit(node, mat4.create());
  }
  check(totalVertices > 0 && totalIndices > 0, 'empty scene');
  const vertices = new Float32Array(totalVertices * GLB_VERTEX_FLOATS);
  const indices = totalVertices > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
  let vertexOffset = 0;
  let indexOffset = 0;

  for (const chunk of chunks) {
    vertices.set(chunk.vertices, vertexOffset);
    indices.set(chunk.indices, indexOffset);
    vertexOffset += chunk.vertices.length;
    indexOffset += chunk.indices.length;
  }
  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);

  for (let i = 0; i < totalVertices; i++) {
    positions.set(vertices.subarray(i * GLB_VERTEX_FLOATS, i * GLB_VERTEX_FLOATS + 3), i * 3);
    normals.set(vertices.subarray(i * GLB_VERTEX_FLOATS + 3, i * GLB_VERTEX_FLOATS + 6), i * 3);
  }
  check(vertices.every(Number.isFinite), 'transformed attributes');

  let pbr: PbrSource | undefined;
  if (groups.some((group) => group.material)) {
    check((document.textures?.length ?? 0) <= 32, 'texture count');
    const textures: PbrTexture[] = (document.textures ?? []).map((texture) => {
      const basisSource = texture.extensions?.KHR_texture_basisu?.source;
      const source = basisSource ?? texture.source;
      const image = source === undefined ? undefined : document.images?.[source];
      const view = image && document.bufferViews[image.bufferView];
      check(
        image &&
          !image.uri &&
          (basisSource === undefined ? ['image/png', 'image/jpeg'].includes(image.mimeType) : image.mimeType === 'image/ktx2') &&
          view &&
          view.buffer === 0 &&
          !view.extensions?.EXT_meshopt_compression,
        'embedded PNG/JPEG/KTX2 image'
      );
      const sampler = texture.sampler === undefined ? {} : document.samplers?.[texture.sampler];
      check(sampler, 'texture sampler');
      const wrapS = sampler.wrapS ?? 10497;
      const wrapT = sampler.wrapT ?? 10497;
      const minFilter = sampler.minFilter ?? 9987;
      const magFilter = sampler.magFilter ?? 9729;
      check(
        [10497, 33071, 33648].includes(wrapS) &&
          [10497, 33071, 33648].includes(wrapT) &&
          [9728, 9729, 9984, 9985, 9986, 9987].includes(minFilter) &&
          [9728, 9729].includes(magFilter),
        'texture sampler values'
      );
      const bytes = new Uint8Array(binary.buffer, binary.byteOffset + (view.byteOffset ?? 0), view.byteLength).slice();
      return { bytes, mimeType: image.mimeType, wrapS, wrapT, minFilter, magFilter };
    });
    const baseVariants = new Map<number, number>();
    for (const group of groups) {
      const index = group.material?.maps[0] ?? -1;
      if (index < 0) {
        continue;
      }
      let variant = baseVariants.get(index);
      if (variant === undefined) {
        const alsoLinear = groups.some((g) => g.material?.maps.slice(1).includes(index));
        variant = alsoLinear ? textures.length : index;
        if (alsoLinear) {
          textures.push({ ...textures[index], bytes: textures[index].bytes.slice(), srgb: true });
        } else {
          textures[index].srgb = true;
        }
        baseVariants.set(index, variant);
      }
      group.material!.maps[0] = variant;
    }
    pbr = { groups, textures };
  }
  return { vertices, positions, normals, indices, ...(pbr ? { pbr } : {}) };
}
