/**
 * The part of the WebGL2 API that the engine and its plugins use, drawn with WebGPU.
 *
 * Every draw call site keeps working unchanged, and code that wants what only WebGPU offers (compute, storage textures)
 * reaches the device through `gpu`. Shaders are translated once, at link time (see glsl-translator.ts).
 *
 * Differences from a real WebGL2 context, all of them inherent to WebGPU:
 * - The GPU cannot be read synchronously. `readPixels` into memory returns the newest finished read of the same area and
 *   starts another one; `readPixelsAsync` gives exact results; reads into a PIXEL_PACK_BUFFER work as in WebGL.
 * - The canvas only holds a picture until the browser has shown it. Call `present()` right before copying the canvas.
 */
import {
  Attachment,
  blendFactor,
  compareFunction,
  FormatInfo,
  formatInfo,
  fromHalfFloat,
  GL,
  GlBuffer,
  GlFramebuffer,
  GlProgram,
  GlRenderbuffer,
  GlShader,
  GlTexture,
  GlUniformLocation,
  GlVertexArray,
  toHalfFloat,
  topologyOf,
  VertexAttribute,
} from './gl-objects';
import { SamplerDimension, SamplerInfo, StageCompiler, translateProgram, VIEWPORT_UNIFORM } from './glsl-translator';
import { PRESENT_WGSL, UTILITY_WGSL } from './utility-shaders';

const RING_SIZE = 4 * 1024 * 1024;
const RING_ALIGNMENT = 256;
/** Buffers up to this size keep a CPU copy when their content type is not known yet. */
const SHADOW_LIMIT = 4 * 1024 * 1024;
const MAX_CACHED_GROUPS = 256;

interface VertexSlot {
  buffer: GlBuffer | null;
  isFloats: boolean;
  offset: number;
  stride: number;
  stepMode: GPUVertexStepMode;
  attributes: GPUVertexAttribute[];
  /** Bytes one element reads, for the bounds check. */
  extent: number;
}

interface VertexState {
  key: string;
  slots: VertexSlot[];
}

interface FenceSync {
  isSignaled: boolean;
}

interface PassTarget {
  width: number;
  height: number;
  samples: number;
  formats: (GPUTextureFormat | null)[];
  depthFormat: GPUTextureFormat | null;
}

export interface WebGpuContextOptions {
  canvas: HTMLCanvasElement;
  device: GPUDevice;
  adapterInfo: GPUAdapterInfo | null;
  context: GPUCanvasContext;
  canvasFormat: GPUTextureFormat;
  compile: StageCompiler;
  /** 1 or 4. */
  samples: number;
}

/** What a plugin gets to draw or compute with WebGPU directly. */
export interface NativeGpu {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
  /** The encoder of the current frame, with no pass open. Do not finish it. */
  encoder: () => GPUCommandEncoder;
  /** The GPU texture behind a WebGL texture, marked as used in this frame. */
  texture: (texture: WebGLTexture) => GPUTexture | null;
  /** The textures behind the bound framebuffer. For the canvas the color is resolved first when it is multisampled. */
  target: () => { color: GPUTexture | null; depth: GPUTexture | null; width: number; height: number; samples: number };
}

const mipCount = (width: number, height: number): number => 1 + Math.floor(Math.log2(Math.max(width, height, 1)));
const isMipFilter = (filter: number): boolean => filter >= GL.NEAREST_MIPMAP_NEAREST;
const addressMode = (wrap: number): GPUAddressMode => {
  if (wrap === GL.REPEAT) {
    return 'repeat';
  }

  return wrap === GL.MIRRORED_REPEAT ? 'mirror-repeat' : 'clamp-to-edge';
};
const channelBits = (format: GPUTextureFormat | undefined): number => {
  if (format?.startsWith('rgba16')) {
    return 16;
  }

  return format?.startsWith('rgba32') ? 32 : 8;
};
const bytesPerComponent = (type: number): number => {
  if (type === GL.FLOAT) {
    return 4;
  }

  return type === GL.UNSIGNED_BYTE ? 1 : 2;
};
const bytesPerTexelChannel = (type: number): number => {
  if (type === GL.FLOAT) {
    return 4;
  }

  return type === GL.HALF_FLOAT ? 2 : 1;
};
const targetOfDimension = (dimension: SamplerDimension): number => {
  switch (dimension) {
    case '3d':
      return GL.TEXTURE_3D;
    case '2d-array':
      return GL.TEXTURE_2D_ARRAY;
    case 'cube':
      return GL.TEXTURE_CUBE_MAP;
    default:
      return GL.TEXTURE_2D;
  }
};
const sampleTypeOf = (kind: SamplerInfo['sampleKind'], isFilterable: boolean): GPUTextureSampleType => {
  if (kind !== 'float') {
    return kind;
  }

  return isFilterable ? 'float' : 'unfilterable-float';
};
const indexFormatOf = (indexType: number | null): GPUIndexFormat | undefined => {
  if (indexType === null) {
    return undefined;
  }

  return indexType === GL.UNSIGNED_INT ? 'uint32' : 'uint16';
};
const bytesOf = (data: ArrayBuffer | ArrayBufferView): Uint8Array =>
  data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
const VERTEX_FORMATS: GPUVertexFormat[] = ['float32', 'float32x2', 'float32x3', 'float32x4'];

/** How many places a direct readPixels remembers. */
const MOST_KEPT_READS = 32;
/** The picture has moved on after this long: a direct readPixels then starts over. */
const OLDEST_READ_MS = 2000;

let isLeaving = false;

/** The browser destroys the device of a page that is closed or left. That is no failure. */
export const isPageLeaving = (): boolean => isLeaving;

globalThis.addEventListener?.('pagehide', () => {
  isLeaving = true;
});
globalThis.addEventListener?.('pageshow', () => {
  isLeaving = false;
});

export class WebGpuGlContext {
  readonly isWebGpu = true;
  readonly canvas: HTMLCanvasElement;
  readonly device: GPUDevice;
  readonly gpu: NativeGpu;
  drawingBufferColorSpace = 'srgb';

  private readonly context_: GPUCanvasContext;
  private readonly adapterInfo_: GPUAdapterInfo | null;
  private readonly compile_: StageCompiler;
  private readonly canvasFormat_: GPUTextureFormat;
  private readonly samples_: number;
  private readonly canFilterFloat32_: boolean;
  private readonly canBlendFloat32_: boolean;

  private encoder_: GPUCommandEncoder | null = null;
  private encoderId_ = 0;
  private pass_: GPURenderPassEncoder | null = null;
  private passTarget_: PassTarget | null = null;
  private passPipeline_: GPURenderPipeline | null = null;
  private isPassStateStale_ = true;
  private afterSubmit_: (() => void)[] = [];
  private isPresentScheduled_ = false;

  private readonly ring_: GPUBuffer;
  private readonly ringData_ = new Uint8Array(RING_SIZE);
  private ringUsed_ = 0;

  /** The framebuffer drawn to when none is bound. Its color texture survives frames, like preserveDrawingBuffer. */
  private readonly canvasTarget_ = new GlFramebuffer();
  private canvasColor_: GlTexture | null = null;
  private canvasMultisampled_: GPUTexture | null = null;
  private canvasDepth_: GPUTexture | null = null;
  private canvasWidth_ = 0;
  private canvasHeight_ = 0;
  private isResolveNeeded_ = false;

  private readonly defaultVertexArray_ = new GlVertexArray();
  private vertexArray_ = this.defaultVertexArray_;
  private readonly vertexStates_ = new WeakMap<GlVertexArray, { revision: number; programs: Map<number, VertexState> }>();
  private arrayBuffer_: GlBuffer | null = null;
  private packBuffer_: GlBuffer | null = null;
  private program_: GlProgram | null = null;
  private drawTarget_: GlFramebuffer | null = null;
  private readTarget_: GlFramebuffer | null = null;
  private renderbuffer_: GlRenderbuffer | null = null;
  private activeUnit_ = 0;
  private readonly units_: Map<number, GlTexture>[] = [];

  private isBlend_ = false;
  private isDepthTest_ = false;
  private isCullFace_ = false;
  private isScissor_ = false;
  private isPolygonOffset_ = false;
  private blend_ = [GL.ONE, GL.ZERO, GL.ONE, GL.ZERO] as number[];
  private depthFunc_ = 0x201;
  private isDepthMask_ = true;
  private colorMask_ = [true, true, true, true];
  private cullFace_: number = GL.BACK;
  private offsetFactor_ = 0;
  private offsetUnits_ = 0;
  private clearColor_: [number, number, number, number] = [0, 0, 0, 0];
  private clearDepth_ = 1;
  private viewport_ = [0, 0, 0, 0];
  private scissorBox_ = [0, 0, 0, 0];
  private isFlipY_ = false;
  private unpackAlignment_ = 4;
  /** Text form of the fixed-function state, rebuilt when a state changes. */
  private stateKey_: string | null = null;

  private readonly samplers_ = new Map<string, GPUSampler>();
  private readonly dummies_ = new Map<string, GlTexture>();
  private zeroBuffer_: GPUBuffer | null = null;
  private readonly utilityModule_: GPUShaderModule;
  private readonly utilityPipelines_ = new Map<string, GPURenderPipeline>();
  private presentPipeline_: GPURenderPipeline | null = null;
  private readonly reads_ = new Map<string, { bytes: Uint8Array | null; at: number; isPending: boolean }>();
  private isLost_ = false;
  private reported_ = new Set<string>();

  constructor(options: WebGpuContextOptions) {
    this.canvas = options.canvas;
    this.device = options.device;
    this.context_ = options.context;
    this.adapterInfo_ = options.adapterInfo;
    this.compile_ = options.compile;
    this.canvasFormat_ = options.canvasFormat;
    this.samples_ = options.samples;
    this.canFilterFloat32_ = options.device.features.has('float32-filterable');
    this.canBlendFloat32_ = options.device.features.has('float32-blendable');
    this.ring_ = this.device.createBuffer({ label: 'uniforms', size: RING_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.utilityModule_ = this.device.createShaderModule({ label: 'utility', code: UTILITY_WGSL });
    this.context_.configure({ device: this.device, format: this.canvasFormat_, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    this.viewport_ = [0, 0, this.canvas.width, this.canvas.height];
    this.scissorBox_ = [0, 0, this.canvas.width, this.canvas.height];

    // Whatever the reason, nothing can be drawn any more, and the user must hear about it.
    void this.device.lost.then(() => {
      this.isLost_ = true;
      const report = () => this.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));

      if (isLeaving) {
        // Only a page that comes back from the back/forward cache gets this event.
        window.addEventListener('pageshow', report, { once: true });
      } else {
        report();
      }
    });
    this.device.addEventListener('uncapturederror', (event) => this.report_((event as GPUUncapturedErrorEvent).error.message));

    this.gpu = {
      device: this.device,
      queue: this.device.queue,
      encoder: () => {
        this.settleClears_(this.target_);
        this.endPass_();
        this.schedulePresent_();

        return this.ensureEncoder_();
      },
      texture: (texture) => {
        const t = texture as unknown as GlTexture;

        t.usedIn = this.encoderId_;

        return t.gpu;
      },
      target: () => this.nativeTarget_(),
    };
  }

  private report_(message: string): void {
    // One bad draw repeats every frame; say it once.
    if (this.reported_.has(message) || this.reported_.size > 50) {
      return;
    }
    this.reported_.add(message);
    // The only place GPU validation errors can surface
    console.error(`[WebGPU] ${message}`);
  }

  /* ------------------------------------------------------------------ frame */

  private ensureEncoder_(): GPUCommandEncoder {
    if (!this.encoder_) {
      this.encoder_ = this.device.createCommandEncoder();
    }

    return this.encoder_;
  }

  private endPass_(): void {
    this.pass_?.end();
    this.pass_ = null;
    this.passTarget_ = null;
    this.passPipeline_ = null;
    this.isPassStateStale_ = true;
  }

  flush(): void {
    this.endPass_();
    if (!this.encoder_) {
      return;
    }
    if (this.ringUsed_ > 0) {
      this.device.queue.writeBuffer(this.ring_, 0, this.ringData_, 0, this.ringUsed_);
    }
    this.device.queue.submit([this.encoder_.finish()]);
    this.encoder_ = null;
    this.encoderId_++;
    this.ringUsed_ = 0;
    const callbacks = this.afterSubmit_;

    this.afterSubmit_ = [];
    for (const callback of callbacks) {
      callback();
    }
  }

  finish(): void {
    this.flush();
  }

  /** WebGL shows the canvas when the frame's script ends. A microtask runs at that point. */
  private schedulePresent_(): void {
    if (this.isPresentScheduled_) {
      return;
    }
    this.isPresentScheduled_ = true;
    queueMicrotask(() => {
      this.isPresentScheduled_ = false;
      this.present();
    });
  }

  /** Puts the drawn picture on the canvas. Runs by itself after each frame; call it before copying the canvas. */
  present(): void {
    if (this.isLost_ || this.canvas.width < 1 || this.canvas.height < 1) {
      return;
    }
    this.ensureCanvasTarget_();
    this.settleClears_(this.canvasTarget_);
    this.resolveCanvas_();
    this.presentPipeline_ ??= this.device.createRenderPipeline({
      label: 'present',
      layout: 'auto',
      vertex: { module: this.device.createShaderModule({ label: 'present', code: PRESENT_WGSL }), entryPoint: 'vs' },
      fragment: { module: this.device.createShaderModule({ label: 'present', code: PRESENT_WGSL }), entryPoint: 'fs', targets: [{ format: this.canvasFormat_ }] },
    });
    const color = this.canvasColor_ as GlTexture;
    const pass = this.ensureEncoder_().beginRenderPass({
      label: 'present',
      colorAttachments: [{ view: this.context_.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    });

    pass.setPipeline(this.presentPipeline_);
    pass.setBindGroup(0, this.device.createBindGroup({ layout: this.presentPipeline_.getBindGroupLayout(0), entries: [{ binding: 0, resource: color.view as GPUTextureView }] }));
    pass.draw(3);
    pass.end();
    this.flush();
  }

  isContextLost(): boolean {
    return this.isLost_;
  }

  /* ------------------------------------------------------------ framebuffers */

  get drawingBufferWidth(): number {
    return this.canvas.width;
  }

  get drawingBufferHeight(): number {
    return this.canvas.height;
  }

  private get target_(): GlFramebuffer {
    return this.drawTarget_ ?? this.canvasTarget_;
  }

  private ensureCanvasTarget_(): void {
    const { width, height } = this.canvas;

    if (this.canvasColor_ && this.canvasWidth_ === width && this.canvasHeight_ === height) {
      return;
    }
    this.flush();
    this.canvasColor_?.gpu?.destroy();
    this.canvasMultisampled_?.destroy();
    this.canvasDepth_?.destroy();
    this.canvasWidth_ = width;
    this.canvasHeight_ = height;
    const color = new GlTexture();

    color.target = GL.TEXTURE_2D;
    color.info = formatInfo(GL.RGBA8);
    color.width = width;
    color.height = height;
    color.gpu = this.device.createTexture({
      label: 'canvas color',
      size: [width, height],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    this.canvasColor_ = color;
    this.canvasMultisampled_ =
      this.samples_ > 1
        ? this.device.createTexture({
            label: 'canvas multisampled',
            size: [width, height],
            format: 'rgba8unorm',
            sampleCount: this.samples_,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
          })
        : null;
    this.canvasDepth_ = this.device.createTexture({
      label: 'canvas depth',
      size: [width, height],
      format: 'depth32float',
      sampleCount: this.samples_,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.canvasTarget_.colors = [{ texture: color, level: 0 }];
    // A resized WebGL canvas starts black.
    this.canvasTarget_.clearColor = [0, 0, 0, 1];
    this.canvasTarget_.clearDepth = 1;
  }

  /** Copies the multisampled canvas picture into the texture that is shown and read. */
  private resolveCanvas_(): void {
    // Without multisampling there is nothing to resolve, but a pass on the canvas can still be open.
    this.endPass_();
    if (!this.isResolveNeeded_ || !this.canvasMultisampled_) {
      return;
    }
    this.isResolveNeeded_ = false;
    this.ensureEncoder_()
      .beginRenderPass({
        label: 'resolve',
        colorAttachments: [{ view: this.canvasMultisampled_.createView(), resolveTarget: this.canvasColor_?.view as GPUTextureView, loadOp: 'load', storeOp: 'store' }],
      })
      .end();
  }

  private nativeTarget_(): ReturnType<NativeGpu['target']> {
    if (!this.drawTarget_) {
      this.ensureCanvasTarget_();
      this.settleClears_(this.canvasTarget_);
      this.resolveCanvas_();
      this.endPass_();

      return { color: this.canvasColor_?.gpu ?? null, depth: this.canvasDepth_, width: this.canvasWidth_, height: this.canvasHeight_, samples: this.samples_ };
    }
    this.settleClears_(this.drawTarget_);
    this.endPass_();
    const color = this.drawTarget_.colors[0]?.texture ?? null;
    const depth = this.drawTarget_.depth?.texture ?? null;

    for (const texture of [color, depth]) {
      if (texture) {
        texture.usedIn = this.encoderId_;
      }
    }

    return { color: color?.gpu ?? null, depth: depth?.gpu ?? null, width: (color ?? depth)?.width ?? 0, height: (color ?? depth)?.height ?? 0, samples: 1 };
  }

  /** Samples per pixel of the canvas. */
  get samples(): number {
    return this.samples_;
  }

  /** The canvas textures for another renderer on this device. Call `shareCanvas()` before it draws. */
  get canvasTextures(): { multisampled: GPUTexture | null; resolved: GPUTexture; depth: GPUTexture } {
    this.ensureCanvasTarget_();

    return { multisampled: this.canvasMultisampled_, resolved: this.canvasColor_?.gpu as GPUTexture, depth: this.canvasDepth_ as GPUTexture };
  }

  /** Submits everything drawn so far, so that another renderer on this device can draw on top and resolve the canvas. */
  shareCanvas(): void {
    this.ensureCanvasTarget_();
    this.settleClears_(this.canvasTarget_);
    this.schedulePresent_();
    this.flush();
    this.isResolveNeeded_ = false;
  }

  /** The same for a framebuffer of ours that the other renderer draws into. */
  shareFramebuffer(framebuffer: WebGLFramebuffer): void {
    this.settleClears_(framebuffer as unknown as GlFramebuffer);
    this.flush();
  }

  private describeTarget_(target: GlFramebuffer): PassTarget | null {
    if (target === this.canvasTarget_) {
      this.ensureCanvasTarget_();

      return { width: this.canvasWidth_, height: this.canvasHeight_, samples: this.samples_, formats: ['rgba8unorm'], depthFormat: 'depth32float' };
    }
    let width = 0;
    let height = 0;
    const formats: (GPUTextureFormat | null)[] = [];

    for (const a of [...target.colors, target.depth]) {
      if (!a) {
        continue;
      }
      const w = Math.max(1, a.texture.width >> a.level);
      const h = Math.max(1, a.texture.height >> a.level);

      if (!a.texture.gpu || (width && (width !== w || height !== h))) {
        return null;
      }
      width = w;
      height = h;
    }
    for (let i = 0; i < target.colors.length; i++) {
      formats.push(target.colors[i]?.texture.info?.format ?? null);
    }

    return width ? { width, height, samples: 1, formats, depthFormat: target.depth?.texture.info?.format ?? null } : null;
  }

  private attachmentView_(a: Attachment): GPUTextureView {
    a.texture.usedIn = this.encoderId_;

    return (a.texture.gpu as GPUTexture).createView({ baseMipLevel: a.level, mipLevelCount: 1, dimension: '2d', arrayLayerCount: 1 });
  }

  /** The open pass on the bound framebuffer; pending clears become its load operations. */
  private ensurePass_(target: GlFramebuffer = this.target_): GPURenderPassEncoder | null {
    if (this.pass_ && target === this.target_ && !target.clearColor && target.clearDepth === null) {
      return this.pass_;
    }
    const description = this.describeTarget_(target);

    if (!description) {
      return null;
    }
    this.endPass_();
    const encoder = this.ensureEncoder_();
    const { clearColor, clearDepth } = target;
    const colorAttachments: (GPURenderPassColorAttachment | null)[] = [];
    let depthView: GPUTextureView | null = null;

    if (target === this.canvasTarget_) {
      const view = this.canvasMultisampled_?.createView() ?? (this.canvasColor_?.view as GPUTextureView);

      colorAttachments.push({ view, loadOp: clearColor ? 'clear' : 'load', storeOp: 'store', clearValue: clearColor ?? undefined });
      depthView = (this.canvasDepth_ as GPUTexture).createView();
      this.isResolveNeeded_ = true;
    } else {
      for (const a of target.colors) {
        colorAttachments.push(a ? { view: this.attachmentView_(a), loadOp: clearColor ? 'clear' : 'load', storeOp: 'store', clearValue: clearColor ?? undefined } : null);
      }
      depthView = target.depth ? this.attachmentView_(target.depth) : null;
    }
    this.pass_ = encoder.beginRenderPass({
      colorAttachments,
      depthStencilAttachment: depthView
        ? { view: depthView, depthLoadOp: clearDepth === null ? 'load' : 'clear', depthStoreOp: 'store', depthClearValue: clearDepth ?? undefined }
        : undefined,
    });
    this.passTarget_ = description;
    target.clearColor = null;
    target.clearDepth = null;
    this.schedulePresent_();

    return this.pass_;
  }

  /** Carries out clears that no draw has picked up, before the picture is used some other way. */
  private settleClears_(target: GlFramebuffer): void {
    if (target.clearColor || target.clearDepth !== null) {
      this.ensurePass_(target);
      this.endPass_();
    }
  }

  createFramebuffer(): GlFramebuffer {
    return new GlFramebuffer();
  }

  deleteFramebuffer(framebuffer: GlFramebuffer | null): void {
    if (framebuffer && this.drawTarget_ === framebuffer) {
      this.bindFramebuffer(GL.FRAMEBUFFER, null);
    }
  }

  bindFramebuffer(target: number, framebuffer: GlFramebuffer | null): void {
    if (target !== GL.DRAW_FRAMEBUFFER) {
      this.readTarget_ = framebuffer;
    }
    if (target === GL.READ_FRAMEBUFFER || this.drawTarget_ === framebuffer) {
      return;
    }
    this.settleClears_(this.target_);
    this.endPass_();
    this.drawTarget_ = framebuffer;
  }

  private attach_(point: number, attachment: Attachment | null): void {
    const fb = this.drawTarget_;

    if (!fb) {
      return;
    }
    this.settleClears_(fb);
    this.endPass_();
    if (point === GL.DEPTH_ATTACHMENT || point === GL.DEPTH_STENCIL_ATTACHMENT) {
      fb.depth = attachment;
    } else {
      const index = point - GL.COLOR_ATTACHMENT0;

      while (fb.colors.length < index) {
        fb.colors.push(null);
      }
      fb.colors[index] = attachment;
      while (fb.colors.length && !fb.colors.at(-1)) {
        fb.colors.pop();
      }
    }
  }

  framebufferTexture2D(_target: number, point: number, _texTarget: number, texture: GlTexture | null, level: number): void {
    this.attach_(point, texture ? { texture, level } : null);
  }

  framebufferRenderbuffer(_target: number, point: number, _rbTarget: number, renderbuffer: GlRenderbuffer | null): void {
    this.attach_(point, renderbuffer ? { texture: renderbuffer, level: 0 } : null);
  }

  checkFramebufferStatus(): number {
    return this.describeTarget_(this.target_) ? GL.FRAMEBUFFER_COMPLETE : GL.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
  }

  getFramebufferAttachmentParameter(_target: number, _point: number, name: number): number {
    const format = this.drawTarget_ ? this.drawTarget_.colors[0]?.texture.info?.format : 'rgba8unorm';

    if (name === GL.FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE) {
      // The canvas is opaque.
      return this.drawTarget_ ? channelBits(format) : 0;
    }

    return format?.endsWith('float') ? GL.FLOAT : GL.UNSIGNED_NORMALIZED;
  }

  /** The attached colors decide the draw buffers; a subset is not used anywhere. */
  drawBuffers(): void {
    // The render pass is built from the attachments of the framebuffer, so there is nothing to select.
  }

  readBuffer(): void {
    // Reads always copy the first color attachment.
  }

  createRenderbuffer(): GlRenderbuffer {
    return new GlRenderbuffer();
  }

  bindRenderbuffer(_target: number, renderbuffer: GlRenderbuffer | null): void {
    this.renderbuffer_ = renderbuffer;
  }

  deleteRenderbuffer(renderbuffer: GlRenderbuffer | null): void {
    this.deleteTexture(renderbuffer);
  }

  renderbufferStorage(_target: number, internalFormat: number, width: number, height: number): void {
    if (this.renderbuffer_) {
      this.renderbuffer_.target = GL.TEXTURE_2D;
      this.allocate_(this.renderbuffer_, formatInfo(internalFormat), width, height, 1, 1);
    }
  }

  clearColor(r: number, g: number, b: number, a: number): void {
    this.clearColor_ = [r, g, b, a];
  }

  clearDepth(depth: number): void {
    this.clearDepth_ = depth;
  }

  clear(mask: number): void {
    const target = this.target_;
    const description = this.describeTarget_(target);

    if (!description) {
      return;
    }
    const isColor = (mask & GL.COLOR_BUFFER_BIT) !== 0 && this.colorMask_.some(Boolean);
    const isDepth = (mask & GL.DEPTH_BUFFER_BIT) !== 0 && this.isDepthMask_ && description.depthFormat !== null;
    const [x, y, w, h] = this.scissorBox_;
    const isPartial = this.isScissor_ && (x > 0 || y > 0 || x + w < description.width || y + h < description.height);

    if (!isColor && !isDepth) {
      return;
    }
    if (isPartial || (isColor && this.colorMask_.includes(false))) {
      this.clearRectangle_(isColor, isDepth);

      return;
    }
    if (isColor) {
      target.clearColor = target === this.canvasTarget_ ? [this.clearColor_[0], this.clearColor_[1], this.clearColor_[2], 1] : [...this.clearColor_];
    }
    if (isDepth) {
      target.clearDepth = this.clearDepth_;
    }
    this.schedulePresent_();
  }

  /** Clears without touching the clear color state. Only the first color attachment is supported. */
  clearBufferfv(buffer: number, index: number, values: ArrayLike<number>): void {
    const { clearColor_, clearDepth_ } = this;

    if (buffer === GL.COLOR && index === 0) {
      this.clearColor_ = [values[0], values[1], values[2], values[3]];
      this.clear(GL.COLOR_BUFFER_BIT);
    } else if (buffer === GL.DEPTH) {
      this.clearDepth_ = values[0];
      this.clear(GL.DEPTH_BUFFER_BIT);
    }
    this.clearColor_ = clearColor_;
    this.clearDepth_ = clearDepth_;
  }

  private clearRectangle_(isColor: boolean, isDepth: boolean): void {
    const pass = this.ensurePass_();
    const target = this.passTarget_;

    if (!pass || !target || !this.applyScissor_(pass, target)) {
      return;
    }
    const mask = isColor ? this.colorMaskBits_ : 0;
    const key = `clear|${target.formats.join()}|${target.depthFormat}|${target.samples}|${mask}|${isDepth}`;
    const pipeline = this.utilityPipeline_(key, () => ({
      label: 'clear',
      layout: 'auto',
      vertex: { module: this.utilityModule_, entryPoint: 'vsClear' },
      fragment: { module: this.utilityModule_, entryPoint: 'fsClear', targets: target.formats.map((format) => (format ? { format, writeMask: mask } : null)) },
      multisample: { count: target.samples },
      depthStencil: target.depthFormat ? { format: target.depthFormat, depthWriteEnabled: isDepth, depthCompare: 'always' } : undefined,
    }));
    const offset = this.reserveRing_(32);

    if (offset < 0) {
      this.clearRectangle_(isColor, isDepth);

      return;
    }
    new Float32Array(this.ringData_.buffer, offset, 5).set([...this.clearColor_, this.clearDepth_]);
    pass.setViewport(0, 0, target.width, target.height, 0, 1);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.ring_, offset, size: 32 } }] }));
    pass.draw(3);
    this.passPipeline_ = null;
    this.isPassStateStale_ = true;
  }

  private utilityPipeline_(key: string, describe: () => GPURenderPipelineDescriptor): GPURenderPipeline {
    let pipeline = this.utilityPipelines_.get(key);

    if (!pipeline) {
      pipeline = this.device.createRenderPipeline(describe());
      this.utilityPipelines_.set(key, pipeline);
    }

    return pipeline;
  }

  /* ------------------------------------------------------------------ state */

  private changeState_(): void {
    this.stateKey_ = null;
  }

  private setCapability_(capability: number, value: boolean): void {
    switch (capability) {
      case GL.BLEND:
        this.isBlend_ = value;
        break;
      case GL.DEPTH_TEST:
        this.isDepthTest_ = value;
        break;
      case GL.CULL_FACE:
        this.isCullFace_ = value;
        break;
      case GL.POLYGON_OFFSET_FILL:
        this.isPolygonOffset_ = value;
        break;
      case GL.SCISSOR_TEST:
        this.isScissor_ = value;
        this.isPassStateStale_ = true;

        return;
      default:
        return;
    }
    this.changeState_();
  }

  enable(capability: number): void {
    this.setCapability_(capability, true);
  }

  disable(capability: number): void {
    this.setCapability_(capability, false);
  }

  isEnabled(capability: number): boolean {
    switch (capability) {
      case GL.BLEND:
        return this.isBlend_;
      case GL.DEPTH_TEST:
        return this.isDepthTest_;
      case GL.CULL_FACE:
        return this.isCullFace_;
      case GL.SCISSOR_TEST:
        return this.isScissor_;
      case GL.POLYGON_OFFSET_FILL:
        return this.isPolygonOffset_;
      default:
        return false;
    }
  }

  blendFunc(source: number, destination: number): void {
    this.blendFuncSeparate(source, destination, source, destination);
  }

  blendFuncSeparate(sourceRgb: number, destinationRgb: number, sourceAlpha: number, destinationAlpha: number): void {
    this.blend_ = [sourceRgb, destinationRgb, sourceAlpha, destinationAlpha];
    this.changeState_();
  }

  depthFunc(value: number): void {
    this.depthFunc_ = value;
    this.changeState_();
  }

  depthMask(value: boolean): void {
    this.isDepthMask_ = value;
    this.changeState_();
  }

  colorMask(r: boolean, g: boolean, b: boolean, a: boolean): void {
    this.colorMask_ = [r, g, b, a];
    this.changeState_();
  }

  private get colorMaskBits_(): number {
    return this.colorMask_.reduce((bits, isOn, i) => bits | (isOn ? 1 << i : 0), 0);
  }

  cullFace(mode: number): void {
    this.cullFace_ = mode;
    this.changeState_();
  }

  polygonOffset(factor: number, units: number): void {
    this.offsetFactor_ = factor;
    this.offsetUnits_ = Math.max(-0x7fffffff, Math.min(0x7fffffff, Math.round(units)));
    this.changeState_();
  }

  /** WebGPU lines are one pixel wide, which is also all that current WebGL drivers draw. */
  lineWidth(): void {
    // WebGPU has no line width.
  }

  hint(): void {
    // WebGPU has no implementation hints.
  }

  viewport(x: number, y: number, width: number, height: number): void {
    this.viewport_ = [x, y, width, height];
    this.isPassStateStale_ = true;
  }

  scissor(x: number, y: number, width: number, height: number): void {
    this.scissorBox_ = [x, y, width, height];
    this.isPassStateStale_ = true;
  }

  pixelStorei(name: number, value: number | boolean): void {
    if (name === GL.UNPACK_FLIP_Y_WEBGL) {
      this.isFlipY_ = Boolean(value);
    } else if (name === GL.UNPACK_ALIGNMENT) {
      this.unpackAlignment_ = Number(value);
    }
  }

  getError(): number {
    return 0;
  }

  getContextAttributes(): WebGLContextAttributes {
    return { alpha: false, antialias: this.samples_ > 1, depth: true, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' };
  }

  getSupportedExtensions(): string[] {
    const names = ['EXT_color_buffer_float', 'EXT_texture_filter_anisotropic', 'WEBGL_debug_renderer_info', 'KHR_parallel_shader_compile'];

    if (this.canFilterFloat32_) {
      names.push('OES_texture_float_linear');
    }
    if (this.canBlendFloat32_) {
      names.push('EXT_float_blend');
    }
    if (this.device.features.has('texture-compression-bc')) {
      names.push('EXT_texture_compression_bptc');
    }
    if (this.device.features.has('texture-compression-astc')) {
      names.push('WEBGL_compressed_texture_astc');
    }
    if (this.device.features.has('texture-compression-etc2')) {
      names.push('WEBGL_compressed_texture_etc');
    }

    return names;
  }

  getExtension(name: string): object | null {
    if (!this.getSupportedExtensions().includes(name)) {
      return null;
    }

    return {
      TEXTURE_MAX_ANISOTROPY_EXT: GL.TEXTURE_MAX_ANISOTROPY,
      MAX_TEXTURE_MAX_ANISOTROPY_EXT: GL.MAX_TEXTURE_MAX_ANISOTROPY,
      UNMASKED_VENDOR_WEBGL: GL.UNMASKED_VENDOR,
      UNMASKED_RENDERER_WEBGL: GL.UNMASKED_RENDERER,
      COMPLETION_STATUS_KHR: GL.COMPLETION_STATUS,
      COMPRESSED_RGBA_BPTC_UNORM_EXT: GL.COMPRESSED_RGBA_BPTC_UNORM,
      COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT: GL.COMPRESSED_SRGB_ALPHA_BPTC_UNORM,
    };
  }

  getShaderPrecisionFormat(): WebGLShaderPrecisionFormat {
    return { precision: 23, rangeMin: 127, rangeMax: 127 } as WebGLShaderPrecisionFormat;
  }

  // A flat lookup, one case per parameter
  getParameter(name: number): unknown {
    const { limits } = this.device;
    const texture = (target: number) => this.units_[this.activeUnit_]?.get(target) ?? null;

    switch (name) {
      case GL.VIEWPORT:
        return new Int32Array(this.viewport_);
      case GL.SCISSOR_BOX:
        return new Int32Array(this.scissorBox_);
      case GL.FRAMEBUFFER_BINDING:
        return this.drawTarget_;
      case GL.READ_FRAMEBUFFER_BINDING:
        return this.readTarget_;
      case GL.RENDERBUFFER_BINDING:
        return this.renderbuffer_;
      case GL.ACTIVE_TEXTURE:
        return GL.TEXTURE0 + this.activeUnit_;
      case GL.TEXTURE_BINDING_2D:
        return texture(GL.TEXTURE_2D);
      case GL.TEXTURE_BINDING_3D:
        return texture(GL.TEXTURE_3D);
      case GL.TEXTURE_BINDING_2D_ARRAY:
        return texture(GL.TEXTURE_2D_ARRAY);
      case GL.CURRENT_PROGRAM:
        return this.program_;
      case GL.VERTEX_ARRAY_BINDING:
        return this.vertexArray_ === this.defaultVertexArray_ ? null : this.vertexArray_;
      case GL.ARRAY_BUFFER_BINDING:
        return this.arrayBuffer_;
      case GL.COLOR_WRITEMASK:
        return [...this.colorMask_];
      case GL.COLOR_CLEAR_VALUE:
        return new Float32Array(this.clearColor_);
      case GL.DEPTH_CLEAR_VALUE:
        return this.clearDepth_;
      case GL.DEPTH_WRITEMASK:
        return this.isDepthMask_;
      case GL.DEPTH_FUNC:
        return this.depthFunc_;
      case GL.BLEND_SRC_RGB:
        return this.blend_[0];
      case GL.BLEND_DST_RGB:
        return this.blend_[1];
      case GL.BLEND_SRC_ALPHA:
        return this.blend_[2];
      case GL.BLEND_DST_ALPHA:
        return this.blend_[3];
      case GL.BLEND:
      case GL.DEPTH_TEST:
      case GL.CULL_FACE:
      case GL.SCISSOR_TEST:
      case GL.POLYGON_OFFSET_FILL:
        return this.isEnabled(name);
      case GL.UNPACK_FLIP_Y_WEBGL:
        return this.isFlipY_;
      case GL.UNPACK_ALIGNMENT:
        return this.unpackAlignment_;
      case GL.MAX_TEXTURE_SIZE:
      case GL.MAX_RENDERBUFFER_SIZE:
        return limits.maxTextureDimension2D;
      case GL.MAX_VIEWPORT_DIMS:
        return new Int32Array([limits.maxTextureDimension2D, limits.maxTextureDimension2D]);
      case GL.MAX_3D_TEXTURE_SIZE:
        return limits.maxTextureDimension3D;
      case GL.MAX_ARRAY_TEXTURE_LAYERS:
        return limits.maxTextureArrayLayers;
      case GL.MAX_TEXTURE_IMAGE_UNITS:
      case GL.MAX_VERTEX_TEXTURE_IMAGE_UNITS:
        return Math.min(limits.maxSampledTexturesPerShaderStage, limits.maxSamplersPerShaderStage);
      case GL.MAX_COMBINED_TEXTURE_IMAGE_UNITS:
        return 32;
      case GL.MAX_VERTEX_ATTRIBS:
        return limits.maxVertexAttributes;
      case GL.MAX_VERTEX_UNIFORM_VECTORS:
      case GL.MAX_FRAGMENT_UNIFORM_VECTORS:
        return limits.maxUniformBufferBindingSize / 16;
      case GL.MAX_VARYING_VECTORS:
        return limits.maxInterStageShaderVariables;
      case GL.MAX_SAMPLES:
        return 4;
      case GL.MAX_DRAW_BUFFERS:
      case GL.MAX_COLOR_ATTACHMENTS:
        return limits.maxColorAttachments;
      case GL.MAX_TEXTURE_MAX_ANISOTROPY:
        return 16;
      case GL.ALIASED_POINT_SIZE_RANGE:
        return new Float32Array([1, 1024]);
      case GL.ALIASED_LINE_WIDTH_RANGE:
        return new Float32Array([1, 1]);
      case GL.VERSION:
        return 'WebGPU (WebGL 2.0 calls)';
      case GL.SHADING_LANGUAGE_VERSION:
        return 'WGSL (from GLSL ES 3.00)';
      case GL.VENDOR:
      case GL.UNMASKED_VENDOR:
        return this.adapterInfo_?.vendor || 'unknown';
      case GL.RENDERER:
      case GL.UNMASKED_RENDERER:
        return ['WebGPU', this.adapterInfo_?.vendor, this.adapterInfo_?.architecture, this.adapterInfo_?.description].filter(Boolean).join(' ');
      default:
        return null;
    }
  }

  /* ---------------------------------------------------------------- buffers */

  createBuffer(): GlBuffer {
    return new GlBuffer();
  }

  deleteBuffer(buffer: GlBuffer | null): void {
    if (!buffer || buffer.isDeleted) {
      return;
    }
    buffer.isDeleted = true;
    this.retire_(buffer.gpu, buffer.usedIn);
    this.retire_(buffer.floats?.gpu ?? null, buffer.usedIn);
    buffer.gpu = null;
    buffer.floats = null;
    buffer.shadow = null;
    if (this.arrayBuffer_ === buffer) {
      this.arrayBuffer_ = null;
    }
  }

  /** Destroys a GPU object once the commands that use it have been submitted. */
  private retire_(object: { destroy: () => void } | null, usedIn: number): void {
    if (!object) {
      return;
    }
    if (usedIn === this.encoderId_ && this.encoder_) {
      this.afterSubmit_.push(() => object.destroy());
    } else {
      object.destroy();
    }
  }

  bindBuffer(target: number, buffer: GlBuffer | null): void {
    if (target === GL.ARRAY_BUFFER) {
      this.arrayBuffer_ = buffer;
    } else if (target === GL.ELEMENT_ARRAY_BUFFER) {
      this.vertexArray_.elements = buffer;
    } else if (target === GL.PIXEL_PACK_BUFFER) {
      this.packBuffer_ = buffer;
    }
  }

  private boundBuffer_(target: number): GlBuffer | null {
    if (target === GL.ELEMENT_ARRAY_BUFFER) {
      return this.vertexArray_.elements;
    }

    return target === GL.PIXEL_PACK_BUFFER ? this.packBuffer_ : this.arrayBuffer_;
  }

  bufferData(target: number, source: number | ArrayBuffer | ArrayBufferView | null, _usage?: number, sourceOffset = 0, length = 0): void {
    const buffer = this.boundBuffer_(target);

    if (!buffer) {
      return;
    }
    const isSize = typeof source === 'number';
    let bytes = isSize || !source ? null : bytesOf(source);

    if (bytes && (sourceOffset || length)) {
      const unit = (source as Uint8Array).BYTES_PER_ELEMENT ?? 1;

      bytes = bytes.subarray(sourceOffset * unit, length ? (sourceOffset + length) * unit : undefined);
    }
    const size = isSize ? source : (bytes?.byteLength ?? 0);

    if (target === GL.PIXEL_PACK_BUFFER) {
      buffer.size = size;
      buffer.readback = null;

      return;
    }
    const isWordData = bytes !== null && ((source as Uint8Array).BYTES_PER_ELEMENT ?? 1) === 4;
    const allocated = Math.max(4, Math.ceil(size / 4) * 4);

    buffer.shadow = isWordData || size > SHADOW_LIMIT ? null : new Uint8Array(allocated);
    if (bytes) {
      buffer.shadow?.set(bytes);
    }
    // A buffer the current frame already draws from is replaced, so that draw keeps the old content.
    if (!buffer.gpu || buffer.gpu.size !== allocated || buffer.usedIn === this.encoderId_) {
      this.retire_(buffer.gpu, buffer.usedIn);
      buffer.gpu = this.device.createBuffer({
        size: allocated,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | GPUBufferUsage.STORAGE,
      });
      buffer.usedIn = -1;
      this.vertexRevision_++;
    } else if (!bytes) {
      this.ensureEncoder_().clearBuffer(buffer.gpu);
    }
    buffer.size = size;
    this.retire_(buffer.floats?.gpu ?? null, buffer.usedIn);
    buffer.floats = null;
    if (buffer.shadow && bytes) {
      this.device.queue.writeBuffer(buffer.gpu, 0, buffer.shadow as Uint8Array<ArrayBuffer>);
    } else if (bytes) {
      this.device.queue.writeBuffer(buffer.gpu, 0, bytes as Uint8Array<ArrayBuffer>);
    }
  }

  private vertexRevision_ = 0;

  bufferSubData(target: number, byteOffset: number, source: ArrayBuffer | ArrayBufferView, sourceOffset = 0, length = 0): void {
    const buffer = this.boundBuffer_(target);

    if (!buffer?.gpu) {
      return;
    }
    let bytes = bytesOf(source);

    if (sourceOffset || length) {
      const unit = (source as Uint8Array).BYTES_PER_ELEMENT ?? 1;

      bytes = bytes.subarray(sourceOffset * unit, length ? (sourceOffset + length) * unit : undefined);
    }
    if (bytes.byteLength === 0 || byteOffset + bytes.byteLength > buffer.size) {
      return;
    }
    if (buffer.usedIn === this.encoderId_ && this.encoder_) {
      this.flush();
    }
    if (buffer.shadow) {
      buffer.shadow.set(bytes, byteOffset);
      const start = byteOffset & ~3;
      const end = Math.min(buffer.shadow.byteLength, Math.ceil((byteOffset + bytes.byteLength) / 4) * 4);

      this.device.queue.writeBuffer(buffer.gpu, start, buffer.shadow as Uint8Array<ArrayBuffer>, start, end - start);
      if (buffer.floats) {
        this.device.queue.writeBuffer(buffer.floats.gpu, byteOffset * 4, Float32Array.from(bytes));
      }
    } else if (byteOffset % 4 === 0 && bytes.byteLength % 4 === 0) {
      this.device.queue.writeBuffer(buffer.gpu, byteOffset, bytes as Uint8Array<ArrayBuffer>);
    } else {
      this.report_(`bufferSubData: a write of ${bytes.byteLength} bytes at ${byteOffset} is not aligned`);
    }
  }

  /** Copies a finished pixel read, or a buffer kept in memory. Other buffers need readBufferAsync; here they read as zeros. */
  getBufferSubData(target: number, byteOffset: number, out: ArrayBufferView, outOffset = 0, length = 0): void {
    const buffer = this.boundBuffer_(target);
    const source = target === GL.PIXEL_PACK_BUFFER ? buffer?.readback : buffer?.shadow;
    const itemBytes = (out as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT ?? 1;
    const start = outOffset * itemBytes;
    const bytes = bytesOf(out).subarray(start, length > 0 ? start + length * itemBytes : undefined);

    if (source) {
      bytes.set(source.subarray(byteOffset, byteOffset + bytes.byteLength));
    } else {
      bytes.fill(0);
    }
  }

  getBufferParameter(target: number, name: number): number {
    return name === GL.BUFFER_SIZE ? (this.boundBuffer_(target)?.size ?? 0) : 0;
  }

  /** The bytes of a vertex buffer, read from the GPU. */
  async readBufferAsync(buffer: WebGLBuffer): Promise<ArrayBuffer | null> {
    const source = buffer as unknown as GlBuffer;

    if (!source.gpu) {
      return null;
    }
    this.flush();
    const staging = this.device.createBuffer({ size: source.gpu.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = this.device.createCommandEncoder();

    encoder.copyBufferToBuffer(source.gpu, 0, staging, 0, source.gpu.size);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const result = staging.getMappedRange().slice(0, source.size);

    staging.destroy();

    return result;
  }

  /* ----------------------------------------------------------- vertex arrays */

  createVertexArray(): GlVertexArray {
    return new GlVertexArray();
  }

  deleteVertexArray(vertexArray: GlVertexArray | null): void {
    if (vertexArray === this.vertexArray_) {
      this.vertexArray_ = this.defaultVertexArray_;
    }
  }

  bindVertexArray(vertexArray: GlVertexArray | null): void {
    this.vertexArray_ = vertexArray ?? this.defaultVertexArray_;
  }

  enableVertexAttribArray(index: number): void {
    this.setAttribute_(index, { isEnabled: true });
  }

  disableVertexAttribArray(index: number): void {
    this.setAttribute_(index, { isEnabled: false });
  }

  vertexAttribPointer(index: number, size: number, type: number, isNormalized: boolean, stride: number, offset: number): void {
    this.setAttribute_(index, { buffer: this.arrayBuffer_, size, type, isNormalized, stride, offset, isInteger: false });
  }

  vertexAttribDivisor(index: number, divisor: number): void {
    this.setAttribute_(index, { divisor });
  }

  private setAttribute_(index: number, change: Partial<VertexAttribute>): void {
    if (index < 0) {
      return;
    }
    const attribute = this.vertexArray_.attribute(index);

    // Many draws set the same pointers again; only a real change costs a new layout.
    for (const key of Object.keys(change) as (keyof VertexAttribute)[]) {
      if (attribute[key] !== change[key]) {
        Object.assign(attribute, change);
        this.vertexArray_.revision++;

        return;
      }
    }
  }

  private vertexState_(program: GlProgram, isPoints: boolean): VertexState | null {
    const array = this.vertexArray_;
    let cached = this.vertexStates_.get(array);

    if (!cached || cached.revision !== array.revision) {
      cached = { revision: array.revision, programs: new Map() };
      this.vertexStates_.set(array, cached);
    }
    const cacheKey = program.id * 2 + (isPoints ? 1 : 0);
    const known = cached.programs.get(cacheKey);

    if (known) {
      return known;
    }
    const slots: VertexSlot[] = [];

    for (const input of program.translated?.attributes ?? []) {
      const columns = { mat2: 2, mat3: 3, mat4: 4 }[input.type] ?? 1;

      for (let c = 0; c < columns; c++) {
        this.addToSlot_(slots, input.location + c, array.attributes[input.location + c], isPoints);
      }
    }
    const state = { slots, key: slots.map((s) => `${s.stride}${s.stepMode[0]}${s.attributes.map((a) => `${a.shaderLocation}:${a.format}@${a.offset}`).join()}`).join('/') };

    cached.programs.set(cacheKey, state);

    return state;
  }

  private addToSlot_(slots: VertexSlot[], shaderLocation: number, a: VertexAttribute | undefined, isPoints: boolean): void {
    if (!a?.isEnabled || !a.buffer) {
      // An attribute without an array reads the constant (0, 0, 0, 1).
      slots.push({ buffer: null, isFloats: false, offset: 0, stride: 0, stepMode: 'instance', attributes: [{ shaderLocation, format: 'float32x4', offset: 0 }], extent: 16 });

      return;
    }
    const isBytes = a.type === GL.UNSIGNED_BYTE && !a.isNormalized;
    const unit = bytesPerComponent(a.type);
    const scale = isBytes ? 4 : 1;
    const size = a.size * unit * scale;
    const stride = (a.stride || a.size * unit) * scale;
    const offset = a.offset * scale;
    const stepMode: GPUVertexStepMode = isPoints || a.divisor > 0 ? 'instance' : 'vertex';
    const format: GPUVertexFormat = a.type === GL.UNSIGNED_BYTE && a.isNormalized ? 'unorm8x4' : VERTEX_FORMATS[a.size - 1];

    if (a.type !== GL.FLOAT && a.type !== GL.UNSIGNED_BYTE) {
      this.report_(`vertexAttribPointer: type 0x${a.type.toString(16)} is not supported`);
    }
    for (const slot of slots) {
      const relative = offset - slot.offset;

      if (slot.buffer === a.buffer && slot.isFloats === isBytes && slot.stride === stride && slot.stepMode === stepMode && relative >= 0 && relative + size <= stride) {
        slot.attributes.push({ shaderLocation, format, offset: relative });
        slot.extent = Math.max(slot.extent, relative + size);

        return;
      }
    }
    // Interleaved data starts its slot at the record, so attributes declared in any order share it.
    const start = offset - (offset % stride);

    slots.push({
      buffer: a.buffer,
      isFloats: isBytes,
      offset: start,
      stride,
      stepMode,
      attributes: [{ shaderLocation, format, offset: offset - start }],
      extent: offset - start + size,
    });
  }

  /** Byte attributes as floats: WebGPU has no format that turns the byte 3 into 3.0. */
  private floatsOf_(buffer: GlBuffer): GPUBuffer | null {
    if (!buffer.floats && buffer.shadow) {
      const data = Float32Array.from(buffer.shadow);
      const gpu = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });

      this.device.queue.writeBuffer(gpu, 0, data);
      buffer.floats = { gpu, count: data.length };
    }

    return buffer.floats?.gpu ?? null;
  }

  /* --------------------------------------------------------------- textures */

  createTexture(): GlTexture {
    return new GlTexture();
  }

  deleteTexture(texture: GlTexture | null): void {
    if (!texture) {
      return;
    }
    this.retire_(texture.gpu, texture.usedIn);
    texture.gpu = null;
    texture.view_ = null;
    texture.revision++;
    for (const unit of this.units_) {
      for (const [target, bound] of unit ?? []) {
        if (bound === texture) {
          unit.delete(target);
        }
      }
    }
  }

  isTexture(texture: GlTexture | null): boolean {
    return Boolean(texture?.gpu);
  }

  activeTexture(unit: number): void {
    this.activeUnit_ = unit - GL.TEXTURE0;
  }

  bindTexture(target: number, texture: GlTexture | null): void {
    this.units_[this.activeUnit_] ??= new Map();
    if (texture) {
      texture.target ||= target;
      this.units_[this.activeUnit_].set(target, texture);
    } else {
      this.units_[this.activeUnit_].delete(target);
    }
  }

  private boundTexture_(target: number): GlTexture | null {
    return this.units_[this.activeUnit_]?.get(target) ?? null;
  }

  texParameteri(target: number, name: number, value: number): void {
    const t = this.boundTexture_(target);

    if (!t) {
      return;
    }
    if (name === GL.TEXTURE_MIN_FILTER) {
      t.minFilter = value;
    } else if (name === GL.TEXTURE_MAG_FILTER) {
      t.magFilter = value;
    } else if (name === GL.TEXTURE_WRAP_S) {
      t.wrapS = value;
    } else if (name === GL.TEXTURE_WRAP_T) {
      t.wrapT = value;
    } else if (name === GL.TEXTURE_WRAP_R) {
      t.wrapR = value;
    } else if (name === GL.TEXTURE_MAX_ANISOTROPY) {
      t.anisotropy = Math.max(1, Math.min(16, Math.round(value)));
    }
    t.revision++;
  }

  texParameterf(target: number, name: number, value: number): void {
    this.texParameteri(target, name, value);
  }

  getTexParameter(target: number, name: number): number | null {
    const t = this.boundTexture_(target);
    const values: Record<number, number | undefined> = {
      [GL.TEXTURE_MIN_FILTER]: t?.minFilter,
      [GL.TEXTURE_MAG_FILTER]: t?.magFilter,
      [GL.TEXTURE_WRAP_S]: t?.wrapS,
      [GL.TEXTURE_WRAP_T]: t?.wrapT,
      [GL.TEXTURE_MAX_ANISOTROPY]: t?.anisotropy,
    };

    return values[name] ?? null;
  }

  private allocate_(texture: GlTexture, info: FormatInfo, width: number, height: number, depth: number, levels: number): void {
    if (texture.gpu && texture.info?.format === info.format && texture.width === width && texture.height === height && texture.depth === depth && texture.levels >= levels) {
      if (texture.usedIn === this.encoderId_) {
        this.flush();
      }

      return;
    }
    if (texture.usedIn === this.encoderId_) {
      this.endPass_();
    }
    this.retire_(texture.gpu, texture.usedIn);
    let usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;

    if (!info.isCompressed && texture.target !== GL.TEXTURE_3D) {
      usage |= GPUTextureUsage.RENDER_ATTACHMENT;
    }
    texture.gpu = this.device.createTexture({
      size: [width, height, depth],
      mipLevelCount: levels,
      format: info.format,
      dimension: texture.target === GL.TEXTURE_3D ? '3d' : '2d',
      usage,
    });
    texture.view_ = null;
    texture.info = info;
    texture.width = width;
    texture.height = height;
    texture.depth = depth;
    texture.levels = levels;
    texture.usedIn = -1;
    texture.revision++;
  }

  /** Gives a texture its whole mip chain, keeping the levels it has. */
  private growMips_(texture: GlTexture): void {
    const levels = mipCount(texture.width, texture.height);
    const old = texture.gpu;
    const { info, width, height, depth, levels: had, usedIn } = texture;

    if (!old || !info || had >= levels) {
      return;
    }
    this.endPass_();
    texture.gpu = null;
    this.allocate_(texture, info, width, height, depth, levels);
    const encoder = this.ensureEncoder_();
    const block = info.isCompressed ? 4 : 1;

    for (let level = 0; level < had; level++) {
      encoder.copyTextureToTexture({ texture: old, mipLevel: level }, { texture: texture.gpu as unknown as GPUTexture, mipLevel: level }, [
        Math.ceil(Math.max(1, width >> level) / block) * block,
        Math.ceil(Math.max(1, height >> level) / block) * block,
        depth,
      ]);
    }
    void usedIn;
    this.afterSubmit_.push(() => old.destroy());
    texture.usedIn = this.encoderId_;
  }

  private ensureLevel_(texture: GlTexture, level: number): void {
    if (level >= texture.levels) {
      this.growMips_(texture);
    }
    if (texture.usedIn === this.encoderId_ && this.encoder_) {
      this.flush();
    }
  }

  /** The two forms of the call: with a size and an array, or with an image. */
  texImage2D(target: number, level: number, internalFormat: number, ...rest: unknown[]): void {
    const texture = this.boundTexture_(target);

    if (!texture) {
      return;
    }
    const info = formatInfo(internalFormat);
    const isImage = rest.length === 3;
    const source = (isImage ? rest[2] : rest[5]) as TexImageSource | ArrayBufferView | null;
    const [width, height] = isImage ? this.imageSize_(source as TexImageSource) : [rest[0] as number, rest[1] as number];

    if (level === 0) {
      this.allocate_(texture, info, width, height, 1, source && isMipFilter(texture.minFilter) && !info.isDepth ? mipCount(width, height) : 1);
    } else {
      this.ensureLevel_(texture, level);
    }
    if (source) {
      const format = (isImage ? rest[0] : rest[3]) as number;
      const type = (isImage ? rest[1] : rest[4]) as number;

      this.upload_(texture, level, 0, 0, 0, width, height, 1, format, type, source);
    }
  }

  texImage3D(
    target: number,
    level: number,
    internalFormat: number,
    width: number,
    height: number,
    depth: number,
    _border: number,
    format: number,
    type: number,
    source: ArrayBufferView | null
  ): void {
    const texture = this.boundTexture_(target);

    if (!texture) {
      return;
    }
    if (level === 0) {
      this.allocate_(texture, formatInfo(internalFormat), width, height, depth, 1);
    } else {
      this.ensureLevel_(texture, level);
    }
    if (source) {
      this.upload_(texture, level, 0, 0, 0, width, height, depth, format, type, source);
    }
  }

  texStorage2D(target: number, levels: number, internalFormat: number, width: number, height: number): void {
    const texture = this.boundTexture_(target);

    if (texture) {
      this.allocate_(texture, formatInfo(internalFormat), width, height, 1, levels);
    }
  }

  texStorage3D(target: number, levels: number, internalFormat: number, width: number, height: number, depth: number): void {
    const texture = this.boundTexture_(target);

    if (texture) {
      this.allocate_(texture, formatInfo(internalFormat), width, height, depth, levels);
    }
  }

  texSubImage2D(target: number, level: number, x: number, y: number, ...rest: unknown[]): void {
    const texture = this.boundTexture_(target);

    if (!texture?.gpu) {
      return;
    }
    const isImage = rest.length === 3;
    const source = (isImage ? rest[2] : rest[4]) as TexImageSource | ArrayBufferView;
    const [width, height] = isImage ? this.imageSize_(source as TexImageSource) : [rest[0] as number, rest[1] as number];

    this.ensureLevel_(texture, level);
    this.upload_(texture, level, x, y, 0, width, height, 1, (isImage ? rest[0] : rest[2]) as number, (isImage ? rest[1] : rest[3]) as number, source);
  }

  texSubImage3D(
    target: number,
    level: number,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    format: number,
    type: number,
    source: ArrayBufferView | TexImageSource
  ): void {
    const texture = this.boundTexture_(target);

    if (texture?.gpu) {
      this.ensureLevel_(texture, level);
      this.upload_(texture, level, x, y, z, width, height, depth, format, type, source);
    }
  }

  compressedTexImage2D(target: number, level: number, internalFormat: number, width: number, height: number, _border: number, data: ArrayBufferView): void {
    const texture = this.boundTexture_(target);
    const info = formatInfo(internalFormat);

    if (!texture) {
      return;
    }
    if (level === 0) {
      this.allocate_(texture, info, width, height, 1, isMipFilter(texture.minFilter) ? mipCount(width, height) : 1);
    } else {
      this.ensureLevel_(texture, level);
    }
    const blocksWide = Math.ceil(width / 4);
    const blocksHigh = Math.ceil(height / 4);

    this.device.queue.writeTexture(
      { texture: texture.gpu as GPUTexture, mipLevel: level },
      bytesOf(data) as Uint8Array<ArrayBuffer>,
      { bytesPerRow: blocksWide * info.bytes, rowsPerImage: blocksHigh },
      [blocksWide * 4, blocksHigh * 4]
    );
  }

  private imageSize_(source: TexImageSource): [number, number] {
    const s = source as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; width: number; height: number };

    return [s.naturalWidth || s.videoWidth || s.width, s.naturalHeight || s.videoHeight || s.height];
  }

  private upload_(
    texture: GlTexture,
    level: number,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    format: number,
    type: number,
    source: TexImageSource | ArrayBufferView
  ): void {
    if (width < 1 || height < 1 || !texture.gpu || !texture.info) {
      return;
    }
    if (!ArrayBuffer.isView(source)) {
      if (typeof ImageData !== 'undefined' && source instanceof ImageData) {
        this.upload_(texture, level, x, y, z, width, height, depth, GL.RGBA, GL.UNSIGNED_BYTE, source.data);

        return;
      }
      // WebGL ignores UNPACK_FLIP_Y for an ImageBitmap.
      const isBitmap = typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;

      this.device.queue.copyExternalImageToTexture(
        { source: source as GPUCopyExternalImageSource, flipY: this.isFlipY_ && !isBitmap },
        { texture: texture.gpu, mipLevel: level, origin: [x, y, z] },
        [width, height]
      );

      return;
    }
    const { bytes, bytesPerRow } = this.packRows_(texture.info, width, height * depth, format, type, source);

    this.device.queue.writeTexture({ texture: texture.gpu, mipLevel: level, origin: [x, y, z] }, bytes as Uint8Array<ArrayBuffer>, { bytesPerRow, rowsPerImage: height }, [
      width,
      height,
      depth,
    ]);
  }

  /** Converts an array in a WebGL layout into rows the texture format accepts. */
  private packRows_(info: FormatInfo, width: number, rows: number, format: number, type: number, source: ArrayBufferView): { bytes: Uint8Array; bytesPerRow: number } {
    const channels = { [GL.RED]: 1, [GL.RG]: 2, [GL.RGB]: 3 }[format as number] ?? 4;
    let bytes = bytesOf(source);
    let unit = bytesPerTexelChannel(type);

    if (type === GL.FLOAT && info.format.endsWith('16float')) {
      const floats = new Float32Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength / 4);

      bytes = new Uint8Array(Uint16Array.from(floats, toHalfFloat).buffer);
      unit = 2;
    }
    const tight = width * channels * unit;
    let stride = Math.ceil(tight / this.unpackAlignment_) * this.unpackAlignment_;

    if (channels === 3) {
      const wide = new Uint8Array(width * rows * 4).fill(255);

      for (let row = 0; row < rows; row++) {
        for (let i = 0; i < width; i++) {
          wide.set(bytes.subarray(row * stride + i * 3, row * stride + i * 3 + 3), (row * width + i) * 4);
        }
      }
      bytes = wide;
      stride = width * 4;
    }
    if (this.isFlipY_) {
      const flipped = new Uint8Array(stride * rows);

      for (let row = 0; row < rows; row++) {
        flipped.set(bytes.subarray(row * stride, (row + 1) * stride), (rows - 1 - row) * stride);
      }
      bytes = flipped;
    }

    return { bytes, bytesPerRow: stride };
  }

  generateMipmap(target: number): void {
    const texture = this.boundTexture_(target);

    if (!texture?.gpu || !texture.info || texture.info.isCompressed || texture.info.isDepth || target === GL.TEXTURE_3D) {
      return;
    }
    this.growMips_(texture);
    this.endPass_();
    const encoder = this.ensureEncoder_();
    const { format } = texture.info;
    const pipeline = this.utilityPipeline_(`mip|${format}`, () => ({
      label: `mipmap ${format}`,
      layout: 'auto',
      vertex: { module: this.utilityModule_, entryPoint: 'vsBlit' },
      fragment: { module: this.utilityModule_, entryPoint: 'fsMip', targets: [{ format }] },
    }));

    for (let layer = 0; layer < texture.depth; layer++) {
      for (let level = 1; level < texture.levels; level++) {
        const view = (mip: number) =>
          texture.gpu?.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 }) as GPUTextureView;
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: view(level), loadOp: 'clear', storeOp: 'store' }] });

        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 1, resource: view(level - 1) }] }));
        pass.draw(3);
        pass.end();
      }
    }
    texture.usedIn = this.encoderId_;
  }

  copyTexSubImage2D(target: number, level: number, xOffset: number, yOffset: number, x: number, y: number, width: number, height: number): void {
    const texture = this.boundTexture_(target);
    const from = this.readTarget_ ?? this.canvasTarget_;

    if (from === this.canvasTarget_) {
      this.ensureCanvasTarget_();
    }
    this.settleClears_(from);
    if (from === this.canvasTarget_) {
      this.resolveCanvas_();
    }
    this.endPass_();
    const source = from.colors[0];

    if (!texture?.gpu || !source?.texture.gpu) {
      return;
    }
    if (source.texture.info?.format !== texture.info?.format) {
      this.report_(`copyTexSubImage2D: ${source.texture.info?.format} does not match ${texture.info?.format}`);

      return;
    }
    this.ensureEncoder_().copyTextureToTexture(
      { texture: source.texture.gpu, mipLevel: source.level, origin: [x, y] },
      { texture: texture.gpu, mipLevel: level, origin: [xOffset, yOffset] },
      [Math.min(width, source.texture.width - x), Math.min(height, source.texture.height - y)]
    );
    source.texture.usedIn = this.encoderId_;
    texture.usedIn = this.encoderId_;
  }

  private sampler_(t: GlTexture, isFilterable: boolean): GPUSampler {
    const isLinear = (f: number) => isFilterable && (f === GL.LINEAR || f === GL.LINEAR_MIPMAP_NEAREST || f === GL.LINEAR_MIPMAP_LINEAR);
    const isMipLinear = isFilterable && t.minFilter >= GL.NEAREST_MIPMAP_LINEAR;
    const mag = isLinear(t.magFilter);
    const min = isLinear(t.minFilter);
    const anisotropy = mag && min && isMipLinear ? t.anisotropy : 1;
    const key = `${mag}${min}${isMipLinear}${isMipFilter(t.minFilter)}${t.wrapS},${t.wrapT},${t.wrapR},${anisotropy}`;
    let sampler = this.samplers_.get(key);

    if (!sampler) {
      sampler = this.device.createSampler({
        magFilter: mag ? 'linear' : 'nearest',
        minFilter: min ? 'linear' : 'nearest',
        mipmapFilter: isMipLinear ? 'linear' : 'nearest',
        addressModeU: addressMode(t.wrapS),
        addressModeV: addressMode(t.wrapT),
        addressModeW: addressMode(t.wrapR),
        lodMaxClamp: isMipFilter(t.minFilter) ? 32 : 0,
        maxAnisotropy: anisotropy,
      });
      this.samplers_.set(key, sampler);
    }

    return sampler;
  }

  /** WebGL reads an unbound or empty texture as opaque black. */
  private dummy_(info: SamplerInfo): GlTexture {
    let texture = this.dummies_.get(info.dimension);

    if (!texture) {
      texture = new GlTexture();
      texture.target = targetOfDimension(info.dimension);
      texture.minFilter = GL.LINEAR;
      this.allocate_(texture, formatInfo(GL.RGBA8), 1, 1, 1, 1);
      this.device.queue.writeTexture({ texture: texture.gpu as unknown as GPUTexture }, new Uint8Array([0, 0, 0, 255]), { bytesPerRow: 4 }, [1, 1]);
      this.dummies_.set(info.dimension, texture);
    }

    return texture;
  }

  /* --------------------------------------------------------------- programs */

  createShader(type: number): GlShader {
    return new GlShader(type);
  }

  shaderSource(shader: GlShader, source: string): void {
    shader.source = source;
  }

  /** Both stages are needed to translate, so errors appear at link time. */
  compileShader(): void {
    // A WebGPU shader module is made from the translated program, not from one GL shader.
  }

  deleteShader(): void {
    // A GL shader only holds its source here; no GPU object to free.
  }

  getShaderSource(shader: GlShader): string {
    return shader.source;
  }

  getShaderParameter(shader: GlShader, name: number): boolean {
    return name === GL.DELETE_STATUS ? false : Boolean(shader);
  }

  getShaderInfoLog(): string {
    return '';
  }

  createProgram(): GlProgram {
    return new GlProgram();
  }

  deleteProgram(program: GlProgram | null): void {
    if (program) {
      program.isLinked = false;
      program.pipelines.clear();
      program.groups.clear();
      if (this.program_ === program) {
        this.program_ = null;
      }
    }
  }

  isProgram(program: GlProgram | null): boolean {
    return Boolean(program?.isLinked);
  }

  attachShader(program: GlProgram, shader: GlShader): void {
    program[shader.type === GL.VERTEX_SHADER ? 'vertex' : 'fragment'] = shader;
  }

  detachShader(): void {
    // A linked program keeps its translated modules, so detaching changes nothing.
  }

  bindAttribLocation(program: GlProgram, index: number, name: string): void {
    program.bound.set(name, index);
  }

  linkProgram(program: GlProgram): void {
    program.isLinked = false;
    program.log = '';
    try {
      const t = translateProgram(program.vertex?.source ?? '', program.fragment?.source ?? '', this.compile_, program.bound);

      program.translated = t;
      program.data = new ArrayBuffer(t.uniformSize);
      program.floats = new Float32Array(program.data);
      program.ints = new Int32Array(program.data);
      program.bytes = new Uint8Array(program.data);
      program.isDirty = true;
      program.units = new Map(t.samplers.map((s) => [s.name, 0]));
      program.modules = {
        vertex: this.device.createShaderModule({ code: t.vertex }),
        fragment: this.device.createShaderModule({ code: t.fragment }),
        points: null,
      };
      program.pipelines.clear();
      program.groups.clear();
      program.layouts.clear();
      program.isLinked = true;
    } catch (error) {
      program.log = error instanceof Error ? error.message : String(error);
      this.report_(program.log);
    }
  }

  validateProgram(): void {
    // WebGPU validates when the module and pipeline are made.
  }

  useProgram(program: GlProgram | null): void {
    this.program_ = program;
  }

  getProgramParameter(program: GlProgram, name: number): boolean | number {
    switch (name) {
      case GL.LINK_STATUS:
      case GL.VALIDATE_STATUS:
        return program.isLinked;
      case GL.COMPLETION_STATUS:
        return true;
      case GL.ACTIVE_UNIFORMS:
        return (program.translated?.uniforms.size ?? 0) + (program.translated?.samplers.length ?? 0);
      case GL.ACTIVE_ATTRIBUTES:
        return program.translated?.attributes.length ?? 0;
      default:
        return false;
    }
  }

  getProgramInfoLog(program: GlProgram): string {
    return program.log;
  }

  getAttribLocation(program: GlProgram, name: string): number {
    return program.translated?.attributes.find((a) => a.name === name)?.location ?? -1;
  }

  /** Uniforms first, then samplers: the order ACTIVE_UNIFORMS counts them in. */
  getActiveUniform(program: GlProgram, index: number): { name: string; size: number } | null {
    const t = program.translated;
    const uniform = t ? [...t.uniforms][index] : undefined;

    if (uniform) {
      const [name, { length }] = uniform;

      return { name: length > 1 ? `${name}[0]` : name, size: length };
    }
    const sampler = t?.samplers[index - t.uniforms.size];

    return sampler ? { name: sampler.name, size: 1 } : null;
  }

  getUniformLocation(program: GlProgram, name: string): GlUniformLocation | null {
    const m = /^(\w+)(?:\[(\d+)\])?$/u.exec(name);
    const translated = program.translated;

    if (!m || !translated) {
      return null;
    }
    if (translated.samplers.some((s) => s.name === m[1])) {
      return { program, sampler: m[1], type: 'sampler', word: 0, strideWords: 0, length: 1 };
    }
    const u = translated.uniforms.get(m[1]);
    const element = Number(m[2] ?? 0);

    return u && element < u.length
      ? { program, sampler: null, type: u.type, word: (u.offset + element * u.stride) / 4, strideWords: u.stride / 4, length: u.length - element }
      : null;
  }

  private setVector_(location: GlUniformLocation | null, values: ArrayLike<number>, size: number): void {
    if (!location) {
      return;
    }
    const { program, type, word, strideWords } = location;

    if (location.sampler !== null) {
      program.units.set(location.sampler, values[0]);

      return;
    }
    const isBool = type === 'bool';
    const target = isBool || type[0] === 'i' || type[0] === 'u' ? program.ints : program.floats;
    const count = Math.min(location.length, Math.floor(values.length / size));

    for (let i = 0; i < count; i++) {
      for (let c = 0; c < size; c++) {
        const value = values[i * size + c];
        const stored = isBool ? Number(Boolean(value)) : value;
        const at = word + i * strideWords + c;

        if (target[at] !== stored) {
          target[at] = stored;
          program.isDirty = true;
        }
      }
    }
  }

  uniform1f(location: GlUniformLocation | null, x: number): void {
    this.setVector_(location, [Number(x)], 1);
  }

  uniform1i(location: GlUniformLocation | null, x: number): void {
    this.setVector_(location, [Number(x)], 1);
  }

  uniform1ui(location: GlUniformLocation | null, x: number): void {
    this.setVector_(location, [x], 1);
  }

  uniform2f(location: GlUniformLocation | null, x: number, y: number): void {
    this.setVector_(location, [x, y], 2);
  }

  uniform2i(location: GlUniformLocation | null, x: number, y: number): void {
    this.setVector_(location, [x, y], 2);
  }

  uniform3f(location: GlUniformLocation | null, x: number, y: number, z: number): void {
    this.setVector_(location, [x, y, z], 3);
  }

  uniform4f(location: GlUniformLocation | null, x: number, y: number, z: number, w: number): void {
    this.setVector_(location, [x, y, z, w], 4);
  }

  uniform1fv(location: GlUniformLocation | null, values: ArrayLike<number>): void {
    this.setVector_(location, values, 1);
  }

  uniform1iv(location: GlUniformLocation | null, values: ArrayLike<number>): void {
    this.setVector_(location, values, 1);
  }

  uniform2fv(location: GlUniformLocation | null, values: ArrayLike<number>): void {
    this.setVector_(location, values, 2);
  }

  uniform3fv(location: GlUniformLocation | null, values: ArrayLike<number>): void {
    this.setVector_(location, values, 3);
  }

  uniform4fv(location: GlUniformLocation | null, values: ArrayLike<number>): void {
    this.setVector_(location, values, 4);
  }

  uniformMatrix4fv(location: GlUniformLocation | null, _transpose: boolean, values: ArrayLike<number>): void {
    // Stored like four vec4 per element: no padding inside or between.
    if (location) {
      this.setVector_({ ...location, length: location.length * 16, strideWords: 1 }, values, 1);
    }
  }

  uniformMatrix3fv(location: GlUniformLocation | null, _transpose: boolean, values: ArrayLike<number>): void {
    // Each column of a mat3 takes four words.
    if (location) {
      this.setVector_({ ...location, length: location.length * 3, strideWords: 4 }, values, 3);
    }
  }

  uniformMatrix2fv(location: GlUniformLocation | null, _transpose: boolean, values: ArrayLike<number>): void {
    this.setVector_(location, values, 4);
  }

  /* ---------------------------------------------------------------- drawing */

  /** Space for uniforms in the ring, or -1 after a flush made room (the pass is gone then; start over). */
  private reserveRing_(size: number): number {
    const offset = this.ringUsed_;
    const needed = Math.ceil(size / RING_ALIGNMENT) * RING_ALIGNMENT;

    if (offset + needed > RING_SIZE) {
      this.flush();

      return -1;
    }
    this.ringUsed_ += needed;

    return offset;
  }

  private applyScissor_(pass: GPURenderPassEncoder, target: PassTarget): boolean {
    if (!this.isScissor_) {
      pass.setScissorRect(0, 0, target.width, target.height);

      return true;
    }
    const [x, y, w, h] = this.scissorBox_;
    const left = Math.max(0, Math.min(target.width, x));
    const bottom = Math.max(0, Math.min(target.height, y));
    const right = Math.max(left, Math.min(target.width, x + w));
    const top = Math.max(bottom, Math.min(target.height, y + h));

    if (right === left || top === bottom) {
      return false;
    }
    pass.setScissorRect(left, bottom, right - left, top - bottom);

    return true;
  }

  private buildStateKey_(): string {
    this.stateKey_ ??= [
      this.isBlend_ ? this.blend_.join() : 'x',
      this.isDepthTest_ ? this.depthFunc_ : 'x',
      this.isDepthTest_ && this.isDepthMask_,
      this.colorMaskBits_,
      this.isCullFace_ ? this.cullFace_ : 'x',
      this.isPolygonOffset_ ? `${this.offsetFactor_},${this.offsetUnits_}` : 'x',
    ].join('|');

    return this.stateKey_;
  }

  private culledSide_(): GPUCullMode {
    return this.cullFace_ === GL.FRONT ? 'front' : 'back';
  }

  private pipeline_(
    program: GlProgram,
    mode: number,
    target: PassTarget,
    vertex: VertexState,
    layoutKey: string,
    layout: GPUPipelineLayout,
    stripIndex: GPUIndexFormat | undefined
  ): GPURenderPipeline {
    const key = `${mode}|${stripIndex ?? ''}|${this.buildStateKey_()}|${target.formats.join()}|${target.depthFormat}|${target.samples}|${layoutKey}|${vertex.key}`;
    const known = program.pipelines.get(key);

    if (known) {
      return known;
    }
    const t = program.translated as NonNullable<GlProgram['translated']>;
    const modules = program.modules as NonNullable<GlProgram['modules']>;
    const isPoints = mode === GL.POINTS;
    const topology = topologyOf(mode) as GPUPrimitiveTopology;
    const isTriangles = topology.startsWith('triangle');
    const [srcRgb, dstRgb, srcAlpha, dstAlpha] = this.blend_;

    if (isPoints) {
      modules.points ??= this.device.createShaderModule({ code: t.pointVertex() });
    }
    const blend: GPUBlendState | undefined = this.isBlend_
      ? {
          color: { srcFactor: blendFactor(srcRgb), dstFactor: blendFactor(dstRgb) },
          alpha: { srcFactor: blendFactor(srcAlpha), dstFactor: blendFactor(dstAlpha) },
        }
      : undefined;
    const canBlend = (format: GPUTextureFormat): boolean => !format.includes('32float') || this.canBlendFloat32_;
    const pipeline = this.device.createRenderPipeline({
      layout,
      vertex: {
        module: isPoints ? (modules.points as GPUShaderModule) : modules.vertex,
        buffers: vertex.slots.map((s) => ({ arrayStride: s.stride, stepMode: s.stepMode, attributes: s.attributes })),
      },
      fragment: {
        module: modules.fragment,
        targets: target.formats.map((format, i) =>
          format ? { format, blend: canBlend(format) ? blend : undefined, writeMask: i < t.outputCount ? this.colorMaskBits_ : 0 } : null
        ),
      },
      primitive: {
        topology,
        stripIndexFormat: topology.endsWith('strip') ? stripIndex : undefined,
        // The picture is stored upside down, which reverses the winding.
        frontFace: 'cw',
        cullMode: this.isCullFace_ && isTriangles && !isPoints ? this.culledSide_() : 'none',
      },
      multisample: { count: target.samples },
      depthStencil: target.depthFormat
        ? {
            format: target.depthFormat,
            depthCompare: this.isDepthTest_ ? compareFunction(this.depthFunc_) : 'always',
            depthWriteEnabled: this.isDepthTest_ && this.isDepthMask_,
            depthBias: this.isPolygonOffset_ && isTriangles && !isPoints ? this.offsetUnits_ : 0,
            depthBiasSlopeScale: this.isPolygonOffset_ && isTriangles && !isPoints ? this.offsetFactor_ : 0,
          }
        : undefined,
    });

    program.pipelines.set(key, pipeline);

    return pipeline;
  }

  private isAttached_(texture: GlTexture): boolean {
    const target = this.drawTarget_;

    return Boolean(target && (target.depth?.texture === texture || target.colors.some((a) => a?.texture === texture)));
  }

  private resolveTextures_(program: GlProgram): { textures: GlTexture[]; layoutKey: string; groupKey: string } {
    const samplers = program.translated?.samplers ?? [];
    const textures: GlTexture[] = [];
    let layoutKey = '';
    let groupKey = '';

    for (const info of samplers) {
      const target = targetOfDimension(info.dimension);
      let texture = this.units_[program.units.get(info.name) ?? 0]?.get(target);

      if (!texture?.gpu || this.isAttached_(texture)) {
        texture = this.dummy_(info);
      }
      const isFilterable = !texture.info?.isDepth && (!texture.info?.isFloat32 || this.canFilterFloat32_);

      textures.push(texture);
      layoutKey += isFilterable ? 'f' : 'u';
      groupKey += `${texture.id}.${texture.revision},`;
    }

    return { textures, layoutKey, groupKey };
  }

  private layout_(program: GlProgram, key: string): { group: GPUBindGroupLayout; pipeline: GPUPipelineLayout } {
    let layout = program.layouts.get(key);

    if (!layout) {
      const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true } }];

      (program.translated?.samplers ?? []).forEach((s, i) => {
        const visibility = (s.isInVertex ? GPUShaderStage.VERTEX : 0) | (s.isInFragment ? GPUShaderStage.FRAGMENT : 0);
        const isFilterable = key[i] === 'f';
        const sampleType = sampleTypeOf(s.sampleKind, isFilterable);

        entries.push(
          { binding: s.binding, visibility, texture: { sampleType, viewDimension: s.dimension } },
          { binding: s.binding + 1, visibility, sampler: { type: isFilterable ? 'filtering' : 'non-filtering' } }
        );
      });
      const group = this.device.createBindGroupLayout({ entries });

      layout = { group, pipeline: this.device.createPipelineLayout({ bindGroupLayouts: [group] }) };
      program.layouts.set(key, layout);
    }

    return layout;
  }

  private bindGroup_(program: GlProgram, layout: GPUBindGroupLayout, layoutKey: string, groupKey: string, textures: GlTexture[]): GPUBindGroup {
    let group = program.groups.get(groupKey);

    if (!group) {
      const t = program.translated as NonNullable<GlProgram['translated']>;
      const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: this.ring_, size: t.uniformSize } }];

      t.samplers.forEach((s, i) => {
        entries.push({ binding: s.binding, resource: textures[i].view as GPUTextureView }, { binding: s.binding + 1, resource: this.sampler_(textures[i], layoutKey[i] === 'f') });
      });
      group = this.device.createBindGroup({ layout, entries });
      if (program.groups.size >= MAX_CACHED_GROUPS) {
        program.groups.clear();
      }
      program.groups.set(groupKey, group);
    }

    return group;
  }

  /** Copies changed uniforms into the ring. False when a flush was needed to make room. */
  private stageUniforms_(program: GlProgram): boolean {
    const viewport = program.translated?.uniforms.get(VIEWPORT_UNIFORM);

    if (viewport) {
      const at = viewport.offset / 4;

      if (program.floats[at] !== this.viewport_[2] || program.floats[at + 1] !== this.viewport_[3]) {
        program.floats[at] = this.viewport_[2];
        program.floats[at + 1] = this.viewport_[3];
        program.isDirty = true;
      }
    }
    if (!program.isDirty && program.ringEncoder === this.encoderId_) {
      return true;
    }
    const offset = this.reserveRing_(program.bytes.byteLength);

    if (offset < 0) {
      return false;
    }
    this.ringData_.set(program.bytes, offset);
    program.ringOffset = offset;
    program.ringEncoder = this.encoderId_;
    program.isDirty = false;

    return true;
  }

  /** Buffers for the draw, or null when one is too small (WebGL refuses such a draw, WebGPU would drop the frame). */
  private bindVertices_(pass: GPURenderPassEncoder, state: VertexState, vertexEnd: number, instanceEnd: number): boolean {
    for (const slot of state.slots) {
      const end = slot.stepMode === 'instance' ? instanceEnd : vertexEnd;

      if (slot.buffer) {
        const size = slot.buffer.size * (slot.isFloats ? 4 : 1);

        if (!slot.buffer.gpu || (end > 0 && slot.offset + (end - 1) * slot.stride + slot.extent > size)) {
          return false;
        }
      }
    }
    for (let i = 0; i < state.slots.length; i++) {
      const slot = state.slots[i];

      if (!slot.buffer) {
        if (!this.zeroBuffer_) {
          this.zeroBuffer_ = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
          this.device.queue.writeBuffer(this.zeroBuffer_, 0, new Float32Array([0, 0, 0, 1]));
        }
        pass.setVertexBuffer(i, this.zeroBuffer_);
        continue;
      }
      const gpu = slot.isFloats ? this.floatsOf_(slot.buffer) : slot.buffer.gpu;

      if (!gpu) {
        return false;
      }
      slot.buffer.usedIn = this.encoderId_;
      pass.setVertexBuffer(i, gpu, slot.offset);
    }

    return true;
  }

  private draw_(mode: number, first: number, count: number, instances: number, indexType: number | null): void {
    const program = this.program_;

    if (!program?.isLinked || count < 1 || instances < 1 || topologyOf(mode) === null || this.isLost_) {
      return;
    }
    const isPoints = mode === GL.POINTS;
    const elements = this.vertexArray_.elements;

    if (indexType !== null && !elements?.gpu) {
      return;
    }
    if (!this.stageUniforms_(program)) {
      this.stageUniforms_(program);
    }
    const vertex = this.vertexState_(program, isPoints) as VertexState;
    const { textures, layoutKey, groupKey } = this.resolveTextures_(program);
    const layout = this.layout_(program, layoutKey);
    const group = this.bindGroup_(program, layout.group, layoutKey, `${layoutKey}${groupKey}`, textures);
    const pass = this.ensurePass_();
    const target = this.passTarget_;

    if (!pass || !target) {
      return;
    }
    // Starting the pass can have flushed (canvas resize); the uniforms then belong to the old encoder.
    if (program.ringEncoder !== this.encoderId_) {
      program.isDirty = true;
      this.stageUniforms_(program);
    }
    const indexFormat = indexFormatOf(indexType);
    const pipeline = this.pipeline_(program, mode, target, vertex, layoutKey, layout.pipeline, indexFormat);

    if (this.isPassStateStale_) {
      const [x, y, w, h] = this.viewport_;

      if (w < 1 || h < 1 || !this.applyScissor_(pass, target)) {
        return;
      }
      pass.setViewport(x, y, w, h, 0, 1);
      this.isPassStateStale_ = false;
    }
    if (!this.bindVertices_(pass, vertex, indexType === null && !isPoints ? first + count : 0, isPoints ? first + count : instances)) {
      return;
    }
    if (this.passPipeline_ !== pipeline) {
      pass.setPipeline(pipeline);
      this.passPipeline_ = pipeline;
    }
    for (const texture of textures) {
      texture.usedIn = this.encoderId_;
    }
    pass.setBindGroup(0, group, [program.ringOffset]);
    if (isPoints) {
      pass.draw(6, count, 0, first);
    } else if (indexFormat && elements?.gpu) {
      const unit = indexFormat === 'uint32' ? 4 : 2;

      if (first + count * unit > elements.size) {
        return;
      }
      elements.usedIn = this.encoderId_;
      pass.setIndexBuffer(elements.gpu, indexFormat);
      pass.drawIndexed(count, instances, first / unit);
    } else {
      pass.draw(count, instances, first);
    }
  }

  drawArrays(mode: number, first: number, count: number): void {
    this.draw_(mode, first, count, 1, null);
  }

  drawArraysInstanced(mode: number, first: number, count: number, instances: number): void {
    this.draw_(mode, first, count, instances, null);
  }

  drawElements(mode: number, count: number, type: number, offset: number): void {
    this.draw_(mode, offset, count, 1, type);
  }

  drawElementsInstanced(mode: number, count: number, type: number, offset: number, instances: number): void {
    this.draw_(mode, offset, count, instances, type);
  }

  /* ----------------------------------------------------------------- reading */

  /** Copies an area of the read framebuffer to the CPU as tightly packed RGBA rows, bottom row first. */
  private readArea_(x: number, y: number, width: number, height: number, type: number): Promise<Uint8Array> | null {
    const from = this.readTarget_ ?? this.canvasTarget_;

    if (from === this.canvasTarget_) {
      this.ensureCanvasTarget_();
    }
    this.settleClears_(from);
    if (from === this.canvasTarget_) {
      this.resolveCanvas_();
    }
    this.endPass_();
    const source = from.colors[0];
    const { info } = source?.texture ?? {};
    const isFloat = type === GL.FLOAT;
    const isSupported = info?.format === 'rgba8unorm' || info?.format === 'rgba16float' || info?.format === 'rgba32float';

    if (!source?.texture.gpu || !info || !isSupported || this.isLost_) {
      return null;
    }
    const left = Math.max(0, x);
    const bottom = Math.max(0, y);
    const w = Math.min(source.texture.width, x + width) - left;
    const h = Math.min(source.texture.height, y + height) - bottom;
    const result = new Uint8Array(width * height * (isFloat ? 16 : 4));

    if (w < 1 || h < 1) {
      return Promise.resolve(result);
    }
    const bytesPerRow = Math.ceil((w * info.bytes) / 256) * 256;
    const staging = this.device.createBuffer({ size: bytesPerRow * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

    this.ensureEncoder_().copyTextureToBuffer({ texture: source.texture.gpu, mipLevel: source.level, origin: [left, bottom] }, { buffer: staging, bytesPerRow }, [w, h]);
    source.texture.usedIn = this.encoderId_;
    this.flush();

    return staging.mapAsync(GPUMapMode.READ).then(() => {
      const mapped = staging.getMappedRange();
      const out = isFloat ? new Float32Array(result.buffer) : result;

      for (let row = 0; row < h; row++) {
        const at = ((row + bottom - y) * width + left - x) * 4;

        if (info.format === 'rgba8unorm') {
          const line = new Uint8Array(mapped, row * bytesPerRow, w * 4);

          out.set(isFloat ? Float32Array.from(line, (v) => v / 255) : line, at);
        } else {
          const line =
            info.format === 'rgba16float'
              ? Float32Array.from(new Uint16Array(mapped, row * bytesPerRow, w * 4), fromHalfFloat)
              : new Float32Array(mapped, row * bytesPerRow, w * 4);

          out.set(isFloat ? line : line.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)), at);
        }
      }
      staging.destroy();

      return result;
    });
  }

  /**
   * WebGPU cannot wait for the GPU, so a direct read delivers the last finished read of exactly this area and starts the
   * next one. Before the first one finishes, and for any other area, it delivers zeros: old pixels of another place
   * would be a wrong answer. Use readPixelsAsync, or a pixel pack buffer with a fence, when one exact read is needed.
   */
  readPixels(x: number, y: number, width: number, height: number, _format: number, type: number, out: ArrayBufferView | number): void {
    if (typeof out === 'number') {
      const buffer = this.packBuffer_;

      if (buffer) {
        buffer.pending = (this.readArea_(x, y, width, height, type) ?? Promise.reject(new Error('Nothing to read')))
          .then((bytes) => {
            buffer.readback = bytes;
          })
          .catch(() => {
            buffer.readback = null;
          })
          .finally(() => {
            buffer.pending = null;
          });
        this.pendingReads_.add(buffer.pending);
        const { pending } = buffer;

        void pending.then(() => this.pendingReads_.delete(pending));
      }

      return;
    }
    const key = `${(this.readTarget_ ?? this.canvasTarget_).id}|${x}|${y}|${width}|${height}|${type}`;
    const read = this.reads_.get(key) ?? { bytes: null, at: 0, isPending: false };

    // Latest last, so that a pointer that moves on leaves its old places at the front to be dropped.
    this.reads_.delete(key);
    this.reads_.set(key, read);
    if (this.reads_.size > MOST_KEPT_READS) {
      this.reads_.delete(this.reads_.keys().next().value!);
    }
    if (read.bytes && performance.now() - read.at < OLDEST_READ_MS) {
      bytesOf(out).set(read.bytes.subarray(0, out.byteLength));
    } else {
      bytesOf(out).fill(0);
    }
    if (!read.isPending) {
      read.isPending = true;
      void (this.readArea_(x, y, width, height, type) ?? Promise.resolve(null))
        .then((bytes) => {
          Object.assign(read, { bytes, at: performance.now() });
        })
        .catch(() => {
          read.bytes = null;
        })
        .finally(() => {
          read.isPending = false;
        });
    }
  }

  private readonly pendingReads_ = new Set<Promise<void>>();

  /** An exact read of the picture as it is at the time of the call. */
  async readPixelsAsync(x: number, y: number, width: number, height: number, type: number, out: ArrayBufferView): Promise<boolean> {
    const bytes = await this.readArea_(x, y, width, height, type);

    if (bytes) {
      bytesOf(out).set(bytes.subarray(0, out.byteLength));
    }

    return Boolean(bytes);
  }

  fenceSync(): FenceSync {
    const sync: FenceSync = { isSignaled: false };

    this.flush();
    void Promise.allSettled([...this.pendingReads_, this.device.queue.onSubmittedWorkDone()]).then(() => {
      sync.isSignaled = true;
    });

    return sync;
  }

  clientWaitSync(sync: FenceSync): number {
    return sync.isSignaled ? GL.ALREADY_SIGNALED : GL.TIMEOUT_EXPIRED;
  }

  deleteSync(): void {
    // A sync is a plain object here; the garbage collector frees it.
  }

  getQuery(): null {
    return null;
  }
}

/** Code reads gl.SOMETHING from the context, so it carries every WebGL2 constant. */
const defineConstants = (): void => {
  const all: Record<string, number> = { ...GL };
  const native = (globalThis as unknown as { WebGL2RenderingContext?: Record<string, unknown> }).WebGL2RenderingContext;

  for (const name of native ? Object.getOwnPropertyNames(native) : []) {
    const value = native?.[name];

    if (typeof value === 'number' && /^[A-Z][A-Z0-9_]+$/u.test(name)) {
      all[name] = value;
    }
  }
  for (const [name, value] of Object.entries(all)) {
    Object.defineProperty(WebGpuGlContext.prototype, name, { value, enumerable: true });
  }
};

defineConstants();

/** The WebGPU context behind `gl`, or null when the page runs on WebGL2. */
export const asWebGpu = (gl: WebGL2RenderingContext | null | undefined): WebGpuGlContext | null =>
  (gl as unknown as WebGpuGlContext | undefined)?.isWebGpu === true ? (gl as unknown as WebGpuGlContext) : null;
