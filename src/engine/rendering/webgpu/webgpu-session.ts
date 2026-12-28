/** The device shared by Three.js and native compute plugins. */
export interface NativeGpu {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
}

let isLeaving = false;

/** The browser destroys the device of a page that is closed or left. That is no failure. */
export const isPageLeaving = (): boolean => isLeaving;

globalThis.addEventListener?.('pagehide', () => {
  isLeaving = true;
});
globalThis.addEventListener?.('pageshow', () => {
  isLeaving = false;
});

/** Owns one claimed canvas and its device, independently of any compatibility drawing. */
export class WebGpuSession {
  readonly nativeGpu: NativeGpu;
  readonly samples = 4;
  get drawingBufferWidth() {
    return this.canvas.width;
  }
  get drawingBufferHeight() {
    return this.canvas.height;
  }
  private isLost_ = false;
  private readonly reported_ = new Set<string>();

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly context: GPUCanvasContext,
    readonly device: GPUDevice,
    readonly adapterInfo: GPUAdapterInfo | null
  ) {
    this.nativeGpu = { device, queue: device.queue };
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
    this.device.addEventListener('uncapturederror', (event) => this.report((event as GPUUncapturedErrorEvent).error.message));
  }
  isContextLost(): boolean {
    return this.isLost_;
  }
  errors(): string[] {
    // Diagnostic strings may contain shader source or asset paths. Keep them local.
    return this.reported_.size ? ['GPU_ERROR'] : [];
  }

  report(message: string): void {
    // One bad draw repeats every frame; say it once.
    if (this.reported_.has(message) || this.reported_.size > 50) {
      return;
    }
    this.reported_.add(message);
    // The only place GPU validation errors can surface
    console.error(`[WebGPU] ${message}`);
  }
}
