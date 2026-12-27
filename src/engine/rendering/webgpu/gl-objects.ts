/** Objects and lookup tables behind the WebGL2-style WebGPU context. */
import type { TranslatedProgram } from './glsl-translator';

/** The WebGL2 numbers this backend handles. Kept here so unit tests run without a browser. */
export const GL = {
  NONE: 0,
  POINTS: 0,
  LINES: 1,
  LINE_STRIP: 3,
  TRIANGLES: 4,
  TRIANGLE_STRIP: 5,
  ZERO: 0,
  ONE: 1,
  SRC_COLOR: 0x300,
  ONE_MINUS_SRC_COLOR: 0x301,
  SRC_ALPHA: 0x302,
  ONE_MINUS_SRC_ALPHA: 0x303,
  DST_ALPHA: 0x304,
  ONE_MINUS_DST_ALPHA: 0x305,
  DST_COLOR: 0x306,
  ONE_MINUS_DST_COLOR: 0x307,
  BLEND_DST_RGB: 0x80c8,
  BLEND_SRC_RGB: 0x80c9,
  BLEND_DST_ALPHA: 0x80ca,
  BLEND_SRC_ALPHA: 0x80cb,
  ARRAY_BUFFER: 0x8892,
  ELEMENT_ARRAY_BUFFER: 0x8893,
  PIXEL_PACK_BUFFER: 0x88eb,
  ARRAY_BUFFER_BINDING: 0x8894,
  BUFFER_SIZE: 0x8764,
  BACK: 0x405,
  FRONT: 0x404,
  CULL_FACE: 0xb44,
  BLEND: 0xbe2,
  DEPTH_TEST: 0xb71,
  SCISSOR_TEST: 0xc11,
  POLYGON_OFFSET_FILL: 0x8037,
  OUT_OF_MEMORY: 0x505,
  DEPTH_WRITEMASK: 0xb72,
  DEPTH_CLEAR_VALUE: 0xb73,
  DEPTH_FUNC: 0xb74,
  VIEWPORT: 0xba2,
  SCISSOR_BOX: 0xc10,
  COLOR_CLEAR_VALUE: 0xc22,
  COLOR_WRITEMASK: 0xc23,
  UNPACK_ALIGNMENT: 0xcf5,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  MAX_TEXTURE_SIZE: 0xd33,
  MAX_RENDERBUFFER_SIZE: 0x84e8,
  MAX_VIEWPORT_DIMS: 0xd3a,
  MAX_TEXTURE_IMAGE_UNITS: 0x8872,
  MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c,
  MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8b4d,
  MAX_VERTEX_ATTRIBS: 0x8869,
  MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb,
  MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd,
  MAX_VARYING_VECTORS: 0x8dfc,
  MAX_SAMPLES: 0x8d57,
  MAX_DRAW_BUFFERS: 0x8824,
  MAX_COLOR_ATTACHMENTS: 0x8cdf,
  MAX_3D_TEXTURE_SIZE: 0x8073,
  MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
  ALIASED_LINE_WIDTH_RANGE: 0x846e,
  ALIASED_POINT_SIZE_RANGE: 0x846d,
  VENDOR: 0x1f00,
  RENDERER: 0x1f01,
  VERSION: 0x1f02,
  SHADING_LANGUAGE_VERSION: 0x8b8c,
  TEXTURE_2D: 0xde1,
  TEXTURE_3D: 0x806f,
  TEXTURE_2D_ARRAY: 0x8c1a,
  TEXTURE_CUBE_MAP: 0x8513,
  TEXTURE_BINDING_2D: 0x8069,
  TEXTURE_BINDING_3D: 0x806a,
  TEXTURE_BINDING_2D_ARRAY: 0x8c1d,
  TEXTURE0: 0x84c0,
  ACTIVE_TEXTURE: 0x84e0,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  TEXTURE_WRAP_R: 0x8072,
  TEXTURE_MAX_ANISOTROPY: 0x84fe,
  MAX_TEXTURE_MAX_ANISOTROPY: 0x84ff,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  NEAREST_MIPMAP_NEAREST: 0x2700,
  LINEAR_MIPMAP_NEAREST: 0x2701,
  NEAREST_MIPMAP_LINEAR: 0x2702,
  LINEAR_MIPMAP_LINEAR: 0x2703,
  REPEAT: 0x2901,
  CLAMP_TO_EDGE: 0x812f,
  MIRRORED_REPEAT: 0x8370,
  BYTE: 0x1400,
  UNSIGNED_BYTE: 0x1401,
  SHORT: 0x1402,
  UNSIGNED_SHORT: 0x1403,
  INT: 0x1404,
  UNSIGNED_INT: 0x1405,
  FLOAT: 0x1406,
  HALF_FLOAT: 0x140b,
  DEPTH_COMPONENT: 0x1902,
  RED: 0x1903,
  RGB: 0x1907,
  RGBA: 0x1908,
  RG: 0x8227,
  R8: 0x8229,
  RG8: 0x822b,
  R16F: 0x822d,
  R32F: 0x822e,
  RG16F: 0x822f,
  RG32F: 0x8230,
  RGB8: 0x8051,
  RGBA8: 0x8058,
  SRGB8_ALPHA8: 0x8c43,
  RGBA16F: 0x881a,
  RGBA32F: 0x8814,
  DEPTH_COMPONENT16: 0x81a5,
  DEPTH_COMPONENT24: 0x81a6,
  DEPTH_COMPONENT32F: 0x8cac,
  COMPRESSED_RGBA_BPTC_UNORM: 0x8e8c,
  COMPRESSED_SRGB_ALPHA_BPTC_UNORM: 0x8e8d,
  COMPRESSED_RGBA8_ETC2_EAC: 0x9278,
  COMPRESSED_SRGB8_ALPHA8_ETC2_EAC: 0x9279,
  COMPRESSED_RGBA_ASTC_4X4: 0x93b0,
  COMPRESSED_SRGB8_ALPHA8_ASTC_4X4: 0x93d0,
  FRAMEBUFFER: 0x8d40,
  RENDERBUFFER: 0x8d41,
  READ_FRAMEBUFFER: 0x8ca8,
  DRAW_FRAMEBUFFER: 0x8ca9,
  FRAMEBUFFER_BINDING: 0x8ca6,
  READ_FRAMEBUFFER_BINDING: 0x8caa,
  RENDERBUFFER_BINDING: 0x8ca7,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
  FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8cd6,
  FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE: 0x8211,
  FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE: 0x8215,
  UNSIGNED_NORMALIZED: 0x8c17,
  COLOR_ATTACHMENT0: 0x8ce0,
  DEPTH_ATTACHMENT: 0x8d00,
  DEPTH_STENCIL_ATTACHMENT: 0x821a,
  COLOR: 0x1800,
  DEPTH: 0x1801,
  COLOR_BUFFER_BIT: 0x4000,
  DEPTH_BUFFER_BIT: 0x100,
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  DELETE_STATUS: 0x8b80,
  VALIDATE_STATUS: 0x8b83,
  ACTIVE_UNIFORMS: 0x8b86,
  ACTIVE_ATTRIBUTES: 0x8b89,
  COMPLETION_STATUS: 0x91b1,
  CURRENT_PROGRAM: 0x8b8d,
  VERTEX_ARRAY_BINDING: 0x85b5,
  ALREADY_SIGNALED: 0x911a,
  TIMEOUT_EXPIRED: 0x911b,
  UNMASKED_VENDOR: 0x9245,
  UNMASKED_RENDERER: 0x9246,
  CONTEXT_LOST_WEBGL: 0x9242,
} as const;

export interface FormatInfo {
  format: GPUTextureFormat;
  bytes: number;
  isCompressed?: boolean;
  isDepth?: boolean;
  /** 32-bit float formats need a device feature before they can be filtered. */
  isFloat32?: boolean;
}

const FORMATS: Record<number, FormatInfo> = {
  [GL.RGBA]: { format: 'rgba8unorm', bytes: 4 },
  [GL.RGBA8]: { format: 'rgba8unorm', bytes: 4 },
  [GL.RGB]: { format: 'rgba8unorm', bytes: 4 },
  [GL.RGB8]: { format: 'rgba8unorm', bytes: 4 },
  [GL.SRGB8_ALPHA8]: { format: 'rgba8unorm-srgb', bytes: 4 },
  [GL.RED]: { format: 'r8unorm', bytes: 1 },
  [GL.R8]: { format: 'r8unorm', bytes: 1 },
  [GL.RG]: { format: 'rg8unorm', bytes: 2 },
  [GL.RG8]: { format: 'rg8unorm', bytes: 2 },
  [GL.R16F]: { format: 'r16float', bytes: 2 },
  [GL.RG16F]: { format: 'rg16float', bytes: 4 },
  [GL.RGBA16F]: { format: 'rgba16float', bytes: 8 },
  [GL.R32F]: { format: 'r32float', bytes: 4, isFloat32: true },
  [GL.RG32F]: { format: 'rg32float', bytes: 8, isFloat32: true },
  [GL.RGBA32F]: { format: 'rgba32float', bytes: 16, isFloat32: true },
  [GL.DEPTH_COMPONENT]: { format: 'depth32float', bytes: 4, isDepth: true },
  [GL.DEPTH_COMPONENT16]: { format: 'depth32float', bytes: 4, isDepth: true },
  [GL.DEPTH_COMPONENT24]: { format: 'depth32float', bytes: 4, isDepth: true },
  [GL.DEPTH_COMPONENT32F]: { format: 'depth32float', bytes: 4, isDepth: true },
  [GL.COMPRESSED_RGBA_BPTC_UNORM]: { format: 'bc7-rgba-unorm', bytes: 16, isCompressed: true },
  [GL.COMPRESSED_SRGB_ALPHA_BPTC_UNORM]: { format: 'bc7-rgba-unorm-srgb', bytes: 16, isCompressed: true },
  [GL.COMPRESSED_RGBA8_ETC2_EAC]: { format: 'etc2-rgba8unorm', bytes: 16, isCompressed: true },
  [GL.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC]: { format: 'etc2-rgba8unorm-srgb', bytes: 16, isCompressed: true },
  [GL.COMPRESSED_RGBA_ASTC_4X4]: { format: 'astc-4x4-unorm', bytes: 16, isCompressed: true },
  [GL.COMPRESSED_SRGB8_ALPHA8_ASTC_4X4]: { format: 'astc-4x4-unorm-srgb', bytes: 16, isCompressed: true },
};

export const formatInfo = (internalFormat: number): FormatInfo => {
  const info = FORMATS[internalFormat];

  if (!info) {
    throw new Error(`WebGPU backend: unsupported texture format 0x${internalFormat.toString(16)}`);
  }

  return info;
};

const BLEND_FACTORS: Record<number, GPUBlendFactor> = {
  [GL.ZERO]: 'zero',
  [GL.ONE]: 'one',
  [GL.SRC_COLOR]: 'src',
  [GL.ONE_MINUS_SRC_COLOR]: 'one-minus-src',
  [GL.SRC_ALPHA]: 'src-alpha',
  [GL.ONE_MINUS_SRC_ALPHA]: 'one-minus-src-alpha',
  [GL.DST_ALPHA]: 'dst-alpha',
  [GL.ONE_MINUS_DST_ALPHA]: 'one-minus-dst-alpha',
  [GL.DST_COLOR]: 'dst',
  [GL.ONE_MINUS_DST_COLOR]: 'one-minus-dst',
};

export const blendFactor = (value: number): GPUBlendFactor => BLEND_FACTORS[value] ?? 'one';

/** gl.NEVER to gl.ALWAYS are consecutive. */
const COMPARE: GPUCompareFunction[] = ['never', 'less', 'equal', 'less-equal', 'greater', 'not-equal', 'greater-equal', 'always'];

export const compareFunction = (value: number): GPUCompareFunction => COMPARE[value - 0x200] ?? 'less-equal';

const TOPOLOGY: Record<number, GPUPrimitiveTopology> = {
  [GL.POINTS]: 'triangle-list',
  [GL.LINES]: 'line-list',
  [GL.LINE_STRIP]: 'line-strip',
  [GL.TRIANGLES]: 'triangle-list',
  [GL.TRIANGLE_STRIP]: 'triangle-strip',
};

export const topologyOf = (mode: number): GPUPrimitiveTopology | null => TOPOLOGY[mode] ?? null;

let nextId = 1;

export class GlBuffer {
  readonly id = nextId++;
  gpu: GPUBuffer | null = null;
  size = 0;
  /** CPU copy, kept for byte and short data: WebGPU writes in units of 4 bytes and has no unscaled byte attributes. */
  shadow: Uint8Array | null = null;
  /** Byte attributes expanded to float, made when a draw first needs them. */
  floats: { gpu: GPUBuffer; count: number } | null = null;
  /** Encoder number that last used the buffer; a write to a buffer in use must wait for that work to be submitted. */
  usedIn = -1;
  /** Bytes read back for gl.PIXEL_PACK_BUFFER. */
  readback: Uint8Array | null = null;
  pending: Promise<void> | null = null;
  isDeleted = false;
}

const viewDimensionOf = (target: number): GPUTextureViewDimension => {
  if (target === GL.TEXTURE_3D) {
    return '3d';
  }

  return target === GL.TEXTURE_2D_ARRAY ? '2d-array' : '2d';
};

export class GlTexture {
  readonly id = nextId++;
  gpu: GPUTexture | null = null;
  target = 0;
  info: FormatInfo | null = null;
  width = 0;
  height = 0;
  depth = 1;
  levels = 1;
  usedIn = -1;
  minFilter: number = GL.NEAREST_MIPMAP_LINEAR;
  magFilter: number = GL.LINEAR;
  wrapS: number = GL.REPEAT;
  wrapT: number = GL.REPEAT;
  wrapR: number = GL.REPEAT;
  anisotropy = 1;
  /** Changes whenever the texture is reallocated or its sampling changes, so cached bindings are not reused. */
  revision = 0;
  view_: GPUTextureView | null = null;

  get view(): GPUTextureView | null {
    if (!this.view_ && this.gpu) {
      this.view_ = this.gpu.createView({
        dimension: viewDimensionOf(this.target),
      });
    }

    return this.view_;
  }
}

/** A renderbuffer is a texture that no shader can bind. */
export class GlRenderbuffer extends GlTexture {}

export interface Attachment {
  texture: GlTexture;
  level: number;
}

export class GlFramebuffer {
  readonly id = nextId++;
  colors: (Attachment | null)[] = [];
  depth: Attachment | null = null;
  /** Clears asked for but not yet carried out; they become the load operation of the next pass. */
  clearColor: [number, number, number, number] | null = null;
  clearDepth: number | null = null;
}

export interface VertexAttribute {
  isEnabled: boolean;
  buffer: GlBuffer | null;
  size: number;
  type: number;
  isNormalized: boolean;
  isInteger: boolean;
  stride: number;
  offset: number;
  divisor: number;
}

export class GlVertexArray {
  readonly id = nextId++;
  attributes: VertexAttribute[] = [];
  elements: GlBuffer | null = null;
  revision = 0;

  attribute(index: number): VertexAttribute {
    this.attributes[index] ??= { isEnabled: false, buffer: null, size: 4, type: GL.FLOAT, isNormalized: false, isInteger: false, stride: 0, offset: 0, divisor: 0 };

    return this.attributes[index];
  }
}

export class GlShader {
  source = '';
  constructor(readonly type: number) {}
}

export class GlProgram {
  readonly id = nextId++;
  vertex: GlShader | null = null;
  fragment: GlShader | null = null;
  bound = new Map<string, number>();
  isLinked = false;
  log = '';
  translated: TranslatedProgram | null = null;
  data = new ArrayBuffer(0);
  floats = new Float32Array(0);
  ints = new Int32Array(0);
  bytes = new Uint8Array(0);
  isDirty = true;
  /** Where the current uniform values are in the ring, and in which encoder. */
  ringOffset = 0;
  ringEncoder = -1;
  units = new Map<string, number>();
  modules: { vertex: GPUShaderModule; fragment: GPUShaderModule; points: GPUShaderModule | null } | null = null;
  layouts = new Map<string, { group: GPUBindGroupLayout; pipeline: GPUPipelineLayout }>();
  groups = new Map<string, GPUBindGroup>();
  pipelines = new Map<string, GPURenderPipeline>();
}

export interface GlUniformLocation {
  program: GlProgram;
  /** Sampler name, or null for a plain uniform. */
  sampler: string | null;
  type: string;
  /** Index into the 32-bit view of the uniform block. */
  word: number;
  /** 32-bit words between array elements. */
  strideWords: number;
  /** Elements from this location to the end of the array. */
  length: number;
}

const float32 = new Float32Array(1);
const float32Bits = new Uint32Array(float32.buffer);

export const toHalfFloat = (value: number): number => {
  float32[0] = value;
  const bits = float32Bits[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  const mantissa = bits & 0x7fffff;

  if (exponent === 0xff) {
    return sign | 0x7c00 | (mantissa ? 0x200 : 0);
  }
  const e = exponent - 112;

  if (e >= 31) {
    return sign | 0x7c00;
  }
  if (e <= 0) {
    return e < -10 ? sign : sign | (((mantissa | 0x800000) >> (14 - e)) + (((mantissa | 0x800000) >> (13 - e)) & 1));
  }

  return sign + ((e << 10) | (mantissa >> 13)) + ((mantissa >> 12) & 1);
};

export const fromHalfFloat = (half: number): number => {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 31;
  const mantissa = half & 0x3ff;

  if (exponent === 0) {
    return sign * 2 ** -24 * mantissa;
  }

  if (exponent === 31) {
    return mantissa ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  }

  return sign * 2 ** (exponent - 25) * (1024 + mantissa);
};
