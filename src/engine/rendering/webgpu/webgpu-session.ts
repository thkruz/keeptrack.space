/** The device shared by Three.js and native compute plugins. */
export interface NativeGpu {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
}

/** Frames the GPU may still be working on when the next one starts. */
const MAX_WAITING_FRAMES = 2;
/** Two waiting frames are normal on a fast screen; they only count as a queue once the oldest is this old. */
const QUEUE_AGE_MS = 20;
/** A frame that takes longer than this no longer holds up the next one: the browser may never report it. */
const WAITING_FRAME_TIMEOUT_MS = 250;

let isLeaving = false;

/** The browser destroys the device of a page that is closed or left. That is no failure. */
export const isPageLeaving = (): boolean => isLeaving;

globalThis.addEventListener?.('pagehide', () => {
  isLeaving = true;
});
globalThis.addEventListener?.('pageshow', () => {
  isLeaving = false;
});

/** Owns one claimed canvas and its device. */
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
  /** Submit times of the frames the GPU has not finished, oldest first. */
  private readonly waiting_: number[] = [];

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
  /** Call after the last submit of a frame. */
  frameSubmitted(): void {
    const submitted = performance.now();
    const done = (): void => {
      const i = this.waiting_.indexOf(submitted);

      if (i >= 0) {
        this.waiting_.splice(i, 1);
      }
    };

    this.waiting_.push(submitted);
    this.device.queue.onSubmittedWorkDone().then(done, done);
  }

  /**
   * True while the GPU is still busy with earlier frames. Another frame would only wait behind them: the picture gets
   * later and the frames come out in bursts. Phones do this when a touch raises the screen to 120 Hz (Pro #1027).
   */
  isBehind(): boolean {
    const now = performance.now();

    while (this.waiting_.length > 0 && now - this.waiting_[0] > WAITING_FRAME_TIMEOUT_MS) {
      this.waiting_.shift();
    }

    return this.waiting_.length >= MAX_WAITING_FRAMES && now - this.waiting_[0] > QUEUE_AGE_MS;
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
