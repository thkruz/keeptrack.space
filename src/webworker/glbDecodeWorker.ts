import { decodeGlb } from '../engine/rendering/mesh/loaders/glb-decode';
import type { GlbDecodeReply } from '../engine/rendering/mesh/loaders/glb-worker-client';
import type { KtxTarget } from '../engine/rendering/mesh/loaders/ktx2-format';
import { transcodeKtxTextures } from '../engine/rendering/mesh/loaders/ktx2-transcoder';
import { buildSurfaceLayer, SURFACE_LAYER_COUNT } from '../engine/rendering/mesh/surface-textures';

self.onmessage = async (event: MessageEvent<{ id: number; data: ArrayBuffer; target?: KtxTarget; job?: 'surface' }>) => {
  const { id, data, target = 'rgba', job } = event.data;

  try {
    if (job === 'surface') {
      const surface = Array.from({ length: SURFACE_LAYER_COUNT }, (_, layer) => buildSurfaceLayer(layer));
      const reply: GlbDecodeReply = { id, surface };

      self.postMessage(reply, { transfer: surface.flat().map((mip) => mip.buffer) });

      return;
    }
    const mesh = await decodeGlb(data);
    if (mesh.pbr) {
      await transcodeKtxTextures(mesh.pbr, target);
    }
    const reply: GlbDecodeReply = { id, mesh };

    self.postMessage(reply, {
      transfer: [
        mesh.vertices.buffer,
        mesh.positions.buffer,
        mesh.normals.buffer,
        mesh.indices.buffer,
        ...(mesh.pbr?.textures.flatMap((texture) => [texture.bytes.buffer, ...(texture.transcoded?.levels.map((level) => level.data.buffer) ?? [])]) ?? []),
      ],
    });
  } catch (error) {
    const reply: GlbDecodeReply = { id, error: error instanceof Error ? error.message : String(error) };

    self.postMessage(reply);
  }
};
