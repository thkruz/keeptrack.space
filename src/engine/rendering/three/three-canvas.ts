import { float, texture, uniform, uv, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { markBottomFirst } from './target-orientation';
import type { PaneRect } from './three-host';

/** WebGL keeps the default framebuffer. WebGPU retains the resolved picture across presentations and captures. */
export class ThreeCanvas {
  readonly target: THREE.RenderTarget | null;
  private readonly copy_: THREE.QuadMesh | null;
  private readonly fill_ = uniform(new THREE.Vector4());
  private readonly clear_: THREE.QuadMesh;

  constructor(
    private readonly renderer_: THREE.WebGPURenderer,
    samples: number
  ) {
    const clear = new THREE.NodeMaterial();
    clear.fragmentNode = this.fill_;
    clear.depthNode = float(1);
    clear.depthFunc = THREE.AlwaysDepth;
    clear.side = THREE.DoubleSide;
    this.clear_ = new THREE.QuadMesh(clear);
    this.target = null;
    this.copy_ = null;
    if (samples) {
      const target = new THREE.RenderTarget(1, 1, {
        samples,
        depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType),
        generateMipmaps: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });
      target.texture.name = 'Main view';
      markBottomFirst(target);
      this.target = target;
      const copy = new THREE.NodeMaterial();
      copy.depthTest = false;
      copy.depthWrite = false;
      copy.side = THREE.DoubleSide;
      copy.fragmentNode = vec4(texture(target.texture, uv().flipY()).rgb, 1);
      this.copy_ = new THREE.QuadMesh(copy);
    }
  }

  /** Only the compatibility hooks need the underlying handles. Three.js owns their lifetime. */
  attachments(width: number, height: number) {
    const target = this.target!;
    if (target.width !== width || target.height !== height) {
      target.setSize(width, height);
    }
    this.renderer_.initRenderTarget(target);
    const backend = this.renderer_.backend as unknown as { get(t: THREE.Texture): { texture: GPUTexture; msaaTexture?: GPUTexture } };
    const color = backend.get(target.texture);
    const depth = backend.get(target.depthTexture!).texture;
    if (!color.texture || !depth || (target.samples > 1 && !color.msaaTexture)) {
      throw new Error('Three.js canvas attachments unavailable');
    }
    return { color: color.texture, depth, multisampled: color.msaaTexture ?? null };
  }

  pane(pane: PaneRect | null, width: number, height: number): void {
    const r = this.renderer_;
    const rect = pane ?? { x: 0, y: 0, width, height };
    if (this.target) {
      this.target.viewport.set(rect.x, rect.y, rect.width, rect.height);
      this.target.scissor.copy(this.target.viewport);
      this.target.scissorTest = !!pane;
    } else {
      const top = height - rect.y - rect.height;
      r.setViewport(rect.x, top, rect.width, rect.height);
      r.setScissor(rect.x, top, rect.width, rect.height);
      r.setScissorTest(!!pane);
    }
  }

  clear(color: readonly number[], pane: PaneRect | null): void {
    const r = this.renderer_;
    r.setRenderTarget(this.target);
    try {
      if (pane) {
        // WebGPU attachment clears ignore scissor. Write far depth and color only inside this pane.
        this.fill_.value.fromArray(color);
        this.clear_.render(r);
      } else {
        r.setClearColor(new THREE.Color(color[0], color[1], color[2]), color[3]);
        r.clear(true, true, false);
      }
    } finally {
      r.setClearColor(0, 0);
      r.setRenderTarget(null);
    }
  }

  present(): void {
    if (!this.copy_) {
      return;
    }
    const r = this.renderer_;
    const previous = r.getRenderTarget();
    r.setRenderTarget(null);
    try {
      this.copy_.render(r);
    } finally {
      r.setRenderTarget(previous);
    }
  }
}
