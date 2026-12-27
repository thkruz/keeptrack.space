import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type * as THREE from 'three/webgpu';
import type { EffectMaker, EffectTools } from './effect-types';
import { getEffectLoader } from './effects';
import type { ThreeEffect } from './fx/effect';
import { EngineTextures } from './model-textures';
import { checkShaders } from './shader-errors';

interface EffectHost {
  readonly isWebGpu: boolean;
  readonly renderer: THREE.WebGPURenderer;
  /** Runs three.js code inside the engine's frame. False when the device or context was lost. */
  use(stage: string, draw: () => void): boolean;
  compileWith(object: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null): Promise<void>;
}

interface Entry {
  effect: ThreeEffect<unknown>;
  state: 'waiting' | 'preparing' | 'ready' | 'failed';
  isRemoved: boolean;
}

/** Runs effects that draw pictures of their own, at the moment in the frame when the caller asks for them. */
export class EffectLayer {
  private readonly makers_ = new Map<string, EffectMaker>();
  private readonly loading_ = new Set<string>();
  private readonly failedKinds_ = new Set<string>();
  private readonly entries_ = new WeakMap<object, Entry>();
  private readonly tools_: EffectTools;
  /** Effects are prepared one after another, for the same reason as the shaders of the scenery. */
  private isPreparing_ = false;

  constructor(private readonly host_: EffectHost) {
    const textures = new EngineTextures(host_.isWebGpu);

    this.tools_ = {
      isWebGpu: host_.isWebGpu,
      renderer: host_.renderer,
      picture: (source, kind) => textures.get(source, kind),
      compileCompute: (nodes) => checkShaders(host_.renderer.compileComputeAsync(nodes)),
    };
  }

  /**
   * Draws the pictures of an effect now. Set the framebuffer, viewport and blending again afterward.
   * @param owner keeps the effect from frame to frame. A scenery part with the same owner reads it with `p.effect()`.
   * @param stage name of this work in the frame profiler
   * @returns false when the caller must use its own shaders: the effect is not ready, or it failed
   */
  run(kind: string, owner: object, input: unknown, stage: string): boolean {
    const entry = this.entries_.get(owner) ?? this.create_(kind, owner);

    if (entry?.state !== 'ready') {
      // With the input of this frame: the pictures of an older one may be deleted, for example after a resize.
      if (entry?.state === 'waiting' && !this.isPreparing_) {
        void this.prepare_(entry, kind, input);
      }

      return false;
    }
    try {
      return this.host_.use(stage, () => {
        entry.effect.update(input);
        entry.effect.render(this.host_.renderer);
      });
    } catch (error) {
      this.fail_(entry, kind, error);

      return false;
    }
  }

  /** The effect of an owner once it can draw */
  get(owner: object): ThreeEffect<unknown> | null {
    const entry = this.entries_.get(owner);

    return entry?.state === 'ready' ? entry.effect : null;
  }

  /** Whether the effect of an owner will never draw, so there is no point in waiting for it */
  hasFailed(kind: string, owner: object): boolean {
    return this.failedKinds_.has(kind) || this.entries_.get(owner)?.state === 'failed';
  }

  /** The user asked for it again: a kind whose code could not be loaded (a lost connection, say) may load once more. */
  retry(kind: string): void {
    if (this.failedKinds_.delete(kind)) {
      this.loading_.delete(kind);
    }
  }

  /** Frees the effect of an owner that will not come back. Remove the scenery parts that read it first. */
  remove(owner: object): void {
    const entry = this.entries_.get(owner);

    if (!entry) {
      return;
    }
    this.entries_.delete(owner);
    entry.isRemoved = true;
    // On WebGL2, three.js would wait forever for a shader that is deleted before it is ready.
    if (entry.state !== 'preparing' && entry.state !== 'failed') {
      entry.effect.dispose();
    }
  }

  private create_(kind: string, owner: object): Entry | null {
    const maker = this.makers_.get(kind);

    if (!maker) {
      this.load_(kind);

      return null;
    }
    const entry: Entry = { effect: maker(this.tools_), state: 'waiting', isRemoved: false };

    this.entries_.set(owner, entry);

    return entry;
  }

  private async prepare_(entry: Entry, kind: string, input: unknown): Promise<void> {
    this.isPreparing_ = true;
    entry.state = 'preparing';
    // After the frame, because it changes the state of the context.
    await Promise.resolve();
    try {
      if (!entry.isRemoved) {
        entry.effect.update(input);
        await entry.effect.prepare((object, camera, target) => this.host_.compileWith(object, camera, target));
        entry.state = 'ready';
      }
    } catch (error) {
      this.fail_(entry, kind, error);
    }
    this.isPreparing_ = false;
    if (entry.isRemoved && (entry.state as Entry['state']) !== 'failed') {
      entry.effect.dispose();
    }
  }

  private fail_(entry: Entry, kind: string, error: unknown): void {
    entry.state = 'failed';
    entry.effect.dispose();
    errorManagerInstance.debug(`The three.js effect "${kind}" failed: ${error}`);
  }

  private load_(kind: string): void {
    if (this.loading_.has(kind)) {
      return;
    }
    const load = getEffectLoader(kind);

    if (!load) {
      throw new Error(`Unknown kind of effect: ${kind}`);
    }
    // A kind that fails to load stays in the set, so the engine keeps its own shaders.
    this.loading_.add(kind);
    load().then(
      (maker) => this.makers_.set(kind, maker),
      (error: unknown) => {
        this.failedKinds_.add(kind);
        errorManagerInstance.debug(`Could not load the three.js effect "${kind}": ${error}`);
      }
    );
  }
}
