import type { SurfaceClassId } from './surface-class';

export interface TextureInfo {
  index: number;
  texCoord?: number;
  scale?: number;
  strength?: number;
  extensions?: Record<string, unknown>;
}

export interface PbrMaterial {
  metallic: number;
  roughness: number;
  normalScale: number;
  occlusionStrength: number;
  doubleSided: boolean;
  /** Base color, metallic/roughness, normal, occlusion texture indices; -1 means absent. */
  maps: number[];
  /** What the part is made of; picks the procedural detail. */
  surface?: SurfaceClassId;
  /** Metres covered by one texture-coordinate unit; 0 without usable coordinates. */
  uvMetres?: number;
  /** The base image is a small repeating pattern, which the procedural detail replaces. */
  isPatternBase?: boolean;
}

export interface PbrGroup {
  start: number;
  count: number;
  material: PbrMaterial | null;
}

export interface PbrTexture {
  transcoded?: { target: string; internalFormat: number; compressed: boolean; levels: { width: number; height: number; data: Uint8Array }[] };
  srgb?: boolean;
  bytes: Uint8Array;
  mimeType: string;
  wrapS: number;
  wrapT: number;
  minFilter: number;
  magFilter: number;
}

export interface PbrSource {
  groups: PbrGroup[];
  textures: PbrTexture[];
}

export interface PbrGpu {
  textureBytes: number;
  textureFormats: string[];
  groups: PbrGroup[];
  textures: import('three/webgpu').Texture[];
  /** Borrowed only by the legacy rover painter. The native textures retain ownership. */
  referenceTextures: () => WebGLTexture[];
}
