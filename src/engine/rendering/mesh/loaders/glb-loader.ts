import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { MeshModel } from '../../mesh-manager';
import { GLB_VERTEX_FLOATS, GLB_VERTEX_LAYOUT } from '../mesh-layout';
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

  async load(name: string, url: string, gl: WebGLRenderingContext): Promise<MeshModel> {
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`GLB request failed: ${response.status}`);
    }
    // Parse before allocating GPU resources; malformed files can fall back cleanly.
    const mesh = await this.decoder_.decode(await response.arrayBuffer(), detectKtxTarget(gl));
    const pbr = mesh.pbr ? await uploadPbrTextures(gl, mesh.pbr) : undefined;
    const vertexBuffer = gl.createBuffer();
    const indexBuffer = gl.createBuffer();

    if (!vertexBuffer || !indexBuffer) {
      gl.deleteBuffer(vertexBuffer);
      gl.deleteBuffer(indexBuffer);
      pbr?.textures.forEach((texture) => {
        gl.deleteTexture(texture);
      });
      throw new Error('Could not allocate GLB buffers');
    }
    try {
      gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    } catch (error) {
      gl.deleteBuffer(vertexBuffer);
      gl.deleteBuffer(indexBuffer);
      pbr?.textures.forEach((texture) => {
        gl.deleteTexture(texture);
      });
      throw error;
    }

    if (pbr) {
      this.requestSurface_();
    }

    return {
      id: -1,
      name,
      pbr,
      layout: GLB_VERTEX_LAYOUT,
      buffers: {
        vertexBuffer,
        indexBuffer,
        vertexCount: mesh.vertices.length / GLB_VERTEX_FLOATS,
        indexCount: mesh.indices.length,
        useUint32Indices: mesh.indices instanceof Uint32Array,
      },
      bounds: mesh.bounds,
      geometry: { vertices: mesh.vertices, positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, attributes: {} },
    };
  }
}
