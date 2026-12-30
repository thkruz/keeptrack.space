import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { MeshModel } from '../../mesh-manager';
import { GLB_VERTEX_LAYOUT } from '../mesh-layout';
import { MeshLoader } from '../mesh-loader';
import { GlbWorkerClient } from './glb-worker-client';
import { detectKtxTarget } from './ktx2-format';
import { uploadPbrTextures } from './pbr-textures';

export class GLBLoader extends MeshLoader {
  private readonly decoder_: GlbWorkerClient;

  private hasAskedForSurface_ = false;

  /** @param onSurface Receives the procedural detail layers once, after the first PBR model has loaded. */
  constructor(
    workerUrl = 'js/glbDecodeWorker.js',
    private readonly onSurface_?: (layers: Uint8Array[][]) => void
  ) {
    super();
    this.decoder_ = new GlbWorkerClient(workerUrl);
  }

  private requestSurface_(): void {
    if (!this.onSurface_ || this.hasAskedForSurface_) {
      return;
    }
    this.hasAskedForSurface_ = true;
    this.decoder_
      .buildSurface()
      .then(this.onSurface_)
      .catch(() => {
        errorManagerInstance.debug('Surface detail is unavailable; models use plain materials');
      });
  }

  supports(extension: string): boolean {
    return extension === '.glb';
  }

  async load(name: string, url: string, graphics: GraphicsDevice): Promise<MeshModel> {
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`GLB request failed: ${response.status}`);
    }
    // Parse before allocating GPU resources; malformed files can fall back cleanly.
    const mesh = await this.decoder_.decode(await response.arrayBuffer(), detectKtxTarget(graphics));
    const pbr = mesh.pbr ? await uploadPbrTextures(graphics, mesh.pbr) : undefined;

    if (pbr) {
      this.requestSurface_();
    }

    return {
      id: -1,
      name,
      pbr,
      layout: GLB_VERTEX_LAYOUT,
      bounds: mesh.bounds,
      geometry: { vertices: mesh.vertices, positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, attributes: {} },
    };
  }
}
