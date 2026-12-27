import type { IrregularBodyShape } from '../../irregular-body-shape';
import type { DecodedGlb } from './glb-decode';
import type { KtxTarget } from './ktx2-format';

export interface BodySurface {
  combined: Float32Array;
  positions: Float32Array;
  indices: Uint16Array | Uint32Array;
  maxRadiusKm: number;
}

export type GlbDecodeReply =
  | { id: number; mesh: DecodedGlb; surface?: never; body?: never; error?: never }
  | { id: number; surface: Uint8Array[][]; mesh?: never; body?: never; error?: never }
  | { id: number; body: BodySurface; mesh?: never; surface?: never; error?: never }
  | { id: number; error: string; mesh?: never; surface?: never; body?: never };

export type WorkerJob =
  { job?: undefined; data: ArrayBuffer; target?: KtxTarget } | { job: 'surface' } | { job: 'body'; shape: IrregularBodyShape; widthSegments: number; heightSegments: number };

interface PendingDecode {
  resolve: (reply: GlbDecodeReply) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** One lazy, reusable worker. Failures reject into OBJ fallback, never synchronous GLB decoding. */
export class GlbWorkerClient {
  private worker_: Worker | null = null;
  private nextId_ = 0;
  private pending_ = new Map<number, PendingDecode>();
  private idleTimer_: ReturnType<typeof setTimeout> | null = null;
  private disabled_ = false;

  constructor(
    private readonly url_: string,
    private readonly timeoutMs_ = 30_000,
    private readonly idleMs_ = 30_000
  ) {}

  dispose(): void {
    this.fail_(new Error('GLB decoder disposed'));
  }

  async decode(data: ArrayBuffer, target?: KtxTarget): Promise<DecodedGlb> {
    const { mesh } = await this.run_({ data, ...(target ? { target } : {}) }, [data]);

    if (!(mesh?.vertices instanceof Float32Array) || !(mesh.indices instanceof Uint16Array || mesh.indices instanceof Uint32Array)) {
      throw new Error('Malformed GLB worker response');
    }

    return mesh;
  }

  /** Mip chains of the procedural surface layers. Takes most of a second, so never on the main thread. */
  async buildSurface(): Promise<Uint8Array[][]> {
    const { surface } = await this.run_({ job: 'surface' }, []);

    if (!surface?.length) {
      throw new Error('Malformed surface worker response');
    }

    return surface;
  }

  /** Generate the same cratered mesh as the synchronous exporter, ready for the GPU. */
  async buildBody(shape: IrregularBodyShape, widthSegments: number, heightSegments: number): Promise<BodySurface> {
    const { body } = await this.run_({ job: 'body', shape, widthSegments, heightSegments }, []);
    const count = (widthSegments + 1) * (heightSegments + 1);

    if (
      !(body?.combined instanceof Float32Array) ||
      body.combined.length !== count * 8 ||
      !(body.positions instanceof Float32Array) ||
      body.positions.length !== count * 3 ||
      !(body.indices instanceof Uint16Array || body.indices instanceof Uint32Array) ||
      body.indices.length !== widthSegments * heightSegments * 6 ||
      !Number.isFinite(body.maxRadiusKm)
    ) {
      throw new Error('Malformed body geometry worker response');
    }

    return body;
  }

  private run_(job: WorkerJob, transfer: Transferable[]): Promise<GlbDecodeReply> {
    if (this.disabled_) {
      return Promise.reject(new Error('GLB decoding worker is unavailable'));
    }
    if (this.idleTimer_) {
      clearTimeout(this.idleTimer_);
      this.idleTimer_ = null;
    }

    return new Promise((resolve, reject) => {
      try {
        if (!this.worker_) {
          this.worker_ = new Worker(this.url_, { name: 'glb-mesh-decoder' });
          this.worker_.onmessage = (event: MessageEvent<GlbDecodeReply>) => this.onMessage_(event.data);
          this.worker_.onerror = (event) => {
            event.preventDefault();
            this.fail_(new Error(`GLB worker failed: ${event.message}`));
          };
          this.worker_.onmessageerror = () => this.fail_(new Error('GLB worker response could not be decoded'));
        }
        const id = ++this.nextId_;
        const timer = setTimeout(() => this.fail_(new Error('GLB worker timed out')), this.timeoutMs_);

        this.pending_.set(id, { resolve, reject, timer });
        this.worker_.postMessage({ id, ...job }, transfer);
      } catch (error) {
        this.fail_(error instanceof Error ? error : new Error(String(error)));
        reject(error);
      }
    });
  }

  private onMessage_(message: GlbDecodeReply): void {
    const pending = this.pending_.get(message.id);

    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.pending_.delete(message.id);
    if (message.error !== undefined) {
      pending.reject(new Error(message.error));
    } else {
      pending.resolve(message);
    }
    if (this.pending_.size === 0) {
      this.idleTimer_ = setTimeout(() => {
        this.worker_?.terminate();
        this.worker_ = null;
        this.idleTimer_ = null;
      }, this.idleMs_);
    }
  }

  private fail_(error: Error): void {
    this.disabled_ = true;
    this.worker_?.terminate();
    this.worker_ = null;
    if (this.idleTimer_) {
      clearTimeout(this.idleTimer_);
      this.idleTimer_ = null;
    }
    for (const pending of this.pending_.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending_.clear();
  }
}
