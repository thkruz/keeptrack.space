export interface DrawingSize {
  readonly drawingBufferWidth: number;
  readonly drawingBufferHeight: number;
}

/** A drawing buffer and, when it is on the page, the canvas that shows it. */
export type CanvasSurface = DrawingSize & { readonly canvas?: Pick<HTMLCanvasElement, 'clientWidth' | 'clientHeight'> };

/** The part of a WebGPU session read here. Written out, so the public types that name GraphicsDevice need no WebGPU globals. */
export interface NativeGraphicsSource extends DrawingSize {
  readonly nativeGpu: object;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly samples: number;
  readonly adapterInfo?: { readonly vendor: string; readonly architecture: string; readonly description: string } | null;
  readonly device: {
    readonly limits: { readonly maxTextureDimension2D: number; readonly maxTextureArrayLayers: number; readonly maxSampledTexturesPerShaderStage: number };
    readonly features: Iterable<string> & { has(name: string): boolean };
    pushErrorScope(filter: 'out-of-memory'): void;
    popErrorScope(): Promise<object | null>;
  };
  isContextLost?(): boolean;
  errors(): string[];
}

const devices = new WeakMap<object, GraphicsDevice>();

export function graphicsFor(source: WebGLRenderingContext | NativeGraphicsSource): GraphicsDevice {
  let graphics = devices.get(source);

  if (!graphics) {
    graphics = new GraphicsDevice(source);
    devices.set(source, graphics);
  }

  return graphics;
}

export class GraphicsDevice {
  constructor(private readonly source_: WebGLRenderingContext | NativeGraphicsSource) {}

  get drawingBufferWidth() {
    return this.source_.drawingBufferWidth;
  }
  get drawingBufferHeight() {
    return this.source_.drawingBufferHeight;
  }
  get canvas() {
    return this.source_.canvas as HTMLCanvasElement;
  }
  get isLost() {
    return !!this.source_.isContextLost?.();
  }
  get maxTextureSize(): number {
    const src = this.source_;
    return 'nativeGpu' in src ? src.device.limits.maxTextureDimension2D : Number(src.getParameter(src.MAX_TEXTURE_SIZE));
  }
  get maxRenderbufferSize(): number {
    const src = this.source_;
    return 'nativeGpu' in src ? src.device.limits.maxTextureDimension2D : Number(src.getParameter(src.MAX_RENDERBUFFER_SIZE));
  }
  /** Most layers that a picture with layers can have */
  get maxTextureLayers(): number {
    const src = this.source_;
    return 'nativeGpu' in src ? src.device.limits.maxTextureArrayLayers : Number(src.getParameter((src as WebGL2RenderingContext).MAX_ARRAY_TEXTURE_LAYERS));
  }
  get textureUnits(): number {
    const src = this.source_;
    return 'nativeGpu' in src ? src.device.limits.maxSampledTexturesPerShaderStage : Number(src.getParameter(src.MAX_TEXTURE_IMAGE_UNITS));
  }
  get highPrecision(): boolean {
    const src = this.source_;
    return 'nativeGpu' in src || (src.getShaderPrecisionFormat(src.FRAGMENT_SHADER, src.HIGH_FLOAT)?.precision ?? 0) > 0;
  }
  get halfFloatColor(): boolean {
    const src = this.source_;
    return 'nativeGpu' in src || !!(src.getExtension('EXT_color_buffer_float') ?? src.getExtension('EXT_color_buffer_half_float'));
  }
  get floatLinear(): boolean {
    const src = this.source_;
    return 'nativeGpu' in src ? src.device.features.has('float32-filterable') : !!src.getExtension('OES_texture_float_linear');
  }
  get attributes(): WebGLContextAttributes | null {
    const src = this.source_;
    return 'nativeGpu' in src ? null : (src.getContextAttributes?.() ?? null);
  }
  compression(feature: 'bc' | 'astc' | 'etc2', extension: string): boolean {
    const src = this.source_;
    return 'nativeGpu' in src ? src.device.features.has(`texture-compression-${feature}`) : !!src.getExtension(extension);
  }

  profile() {
    const src = this.source_;
    const common = {
      maxTextureSize: this.maxTextureSize || 0,
      maxRenderbufferSize: this.maxRenderbufferSize || 0,
      maxTextureImageUnits: this.textureUnits || 0,
      drawingBuffer: `${this.drawingBufferWidth}x${this.drawingBufferHeight}`,
    };
    if ('nativeGpu' in src) {
      const info = src.adapterInfo;
      return {
        ...common,
        contextType: 'webgpu' as const,
        vendor: info?.vendor || 'unknown',
        renderer: info?.description || info?.architecture || 'unknown',
        version: 'WebGPU',
        shadingLanguageVersion: 'WGSL',
        maxSamples: src.samples,
        timerQuerySupported: src.device.features.has('timestamp-query'),
        extensions: Array.from(src.device.features),
        contextAttributes: null,
      };
    }
    const debug = src.getExtension('WEBGL_debug_renderer_info');
    const attrs = this.attributes;
    return {
      ...common,
      contextType: 'webgl2' as const,
      vendor: debug ? String(src.getParameter(debug.UNMASKED_VENDOR_WEBGL)) : 'unknown',
      renderer: debug ? String(src.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown',
      version: String(src.getParameter(src.VERSION)),
      shadingLanguageVersion: String(src.getParameter(src.SHADING_LANGUAGE_VERSION)),
      maxSamples: Number(src.getParameter((src as WebGL2RenderingContext).MAX_SAMPLES)) || 0,
      timerQuerySupported: !!src.getExtension('EXT_disjoint_timer_query_webgl2'),
      extensions: src.getSupportedExtensions?.() ?? [],
      contextAttributes: attrs ? { ...attrs } : null,
    };
  }

  consumeOutOfMemory(): boolean {
    const source = this.source_;
    return !('nativeGpu' in source) && source.getError() === source.OUT_OF_MEMORY;
  }

  checkMemory(allocate: () => void, onFailure: () => void): void {
    const src = this.source_;
    if ('nativeGpu' in src) {
      src.device.pushErrorScope('out-of-memory');
      try {
        allocate();
      } finally {
        void src.device.popErrorScope().then((error) => {
          if (error) {
            onFailure();
          }
        });
      }
    } else {
      allocate();
      if (src.getError() === src.OUT_OF_MEMORY) {
        onFailure();
      }
    }
  }

  errors(): string[] {
    const gl = this.source_;
    if ('nativeGpu' in gl) {
      return gl.errors();
    }
    const names = ['INVALID_ENUM', 'INVALID_VALUE', 'INVALID_OPERATION', 'INVALID_FRAMEBUFFER_OPERATION', 'OUT_OF_MEMORY', 'CONTEXT_LOST_WEBGL'] as const;
    const errors: string[] = [];
    while (errors.length < 10) {
      const code = gl.getError();
      if (code === gl.NO_ERROR) {
        return errors;
      }
      errors.push(names.find((name) => gl[name] === code) ?? `Unknown error (${code})`);
    }
    return [...errors, 'Max error loop count reached'];
  }
}
