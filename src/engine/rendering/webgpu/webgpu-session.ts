/** The device shared by Three.js and native compute plugins. */
export interface NativeGpu {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
}

/** Frames the GPU may still be working on when the next one starts. */
const MAX_WAITING_FRAMES = 2;
/** Two waiting frames are normal on a fast screen; they only count as a queue once the oldest is this old. */
const QUEUE_AGE_MS = 20;
/**
 * Even pace. A phone screen that goes to 120 Hz when touched asks for frames faster than its GPU makes them. They then
 * come in twos and threes with a gap behind them. Drawing at every second refresh shows about as many pictures without
 * the gaps, and the slowest ones come almost twice as fast (Pro #1027).
 *
 * It starts after this many refreshes were skipped within a second, and is given up now and then to try the full rate.
 */
const EVEN_PACE_SKIPS = 6;
const EVEN_PACE_MS = 60_000;
/** Longest time between refreshes of a screen that is fast enough: at 90 Hz every second refresh would be only 45 a second. */
const FAST_REFRESH_MS = 9.5;
/** Shortest time between frames at an even pace: two refreshes at 120 or 144 Hz, less a margin for refreshes that come early */
const EVEN_FRAME_MS = 11;
/** At an even pace two frames are always under way */
const EVEN_WAITING_FRAMES = 3;
/** Refreshes that the refresh time is taken from */
const REFRESHES = 15;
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
  /** Times between the last refreshes of the screen */
  private readonly refreshes_: number[] = [];
  private lastRefresh_ = 0;
  private lastStart_ = 0;
  /** When refreshes were skipped because the GPU was busy, in the last second */
  private readonly skips_: number[] = [];
  private evenPaceUntil_ = 0;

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
   * Whether to draw a frame at this refresh of the screen. Call it once at each refresh.
   *
   * Not while the GPU is still busy with earlier frames: another one would only wait behind them, the picture would get
   * later and the frames would come out in bursts.
   */
  startFrame(): boolean {
    const now = performance.now();

    while (this.waiting_.length > 0 && now - this.waiting_[0] > WAITING_FRAME_TIMEOUT_MS) {
      this.waiting_.shift();
    }
    this.refreshes_.push(now - this.lastRefresh_);
    this.lastRefresh_ = now;
    if (this.refreshes_.length > REFRESHES) {
      this.refreshes_.shift();
    }
    const isEven = now < this.evenPaceUntil_ && this.isFastScreen_();

    if (isEven && now - this.lastStart_ < EVEN_FRAME_MS) {
      return false;
    }
    if (this.waiting_.length >= (isEven ? EVEN_WAITING_FRAMES : MAX_WAITING_FRAMES) && now - this.waiting_[0] > QUEUE_AGE_MS) {
      this.noteSkip_(now);

      return false;
    }
    this.lastStart_ = now;

    return true;
  }

  private isFastScreen_(): boolean {
    const sorted = [...this.refreshes_].sort((a, b) => a - b);

    return sorted.length === REFRESHES && sorted[(REFRESHES - 1) / 2] < FAST_REFRESH_MS;
  }

  private noteSkip_(now: number): void {
    this.skips_.push(now);
    while (now - this.skips_[0] > 1000) {
      this.skips_.shift();
    }
    if (this.skips_.length >= EVEN_PACE_SKIPS) {
      this.evenPaceUntil_ = now + EVEN_PACE_MS;
      this.skips_.length = 0;
    }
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
