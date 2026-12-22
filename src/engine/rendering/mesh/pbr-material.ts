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
  textures: WebGLTexture[];
}
