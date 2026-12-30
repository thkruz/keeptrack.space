import { buildIrregularSurface } from '../engine/rendering/irregular-body-shape';
import { decodeGlb } from '../engine/rendering/mesh/loaders/glb-decode';
import type { GlbDecodeReply, WorkerJob } from '../engine/rendering/mesh/loaders/glb-worker-client';
import { transcodeKtxTextures } from '../engine/rendering/mesh/loaders/ktx2-transcoder';
import { buildSurfaceLayer, SURFACE_LAYER_COUNT } from '../engine/rendering/mesh/surface-textures';

self.onmessage = async (event: MessageEvent<WorkerJob & { id: number }>) => {
  const request = event.data;
  const { id, job } = request;

  try {
    if ('shape' in request) {
      const { shape, widthSegments, heightSegments } = request;
      const { combined, indices, positions, maxRadiusKm } = buildIrregularSurface(shape, widthSegments, heightSegments);
      const body = {
        combined: new Float32Array(combined),
        indices: positions.length / 3 > 65536 ? new Uint32Array(indices) : new Uint16Array(indices),
        positions,
        maxRadiusKm,
      };
      const reply: GlbDecodeReply = { id, body };

      self.postMessage(reply, { transfer: [body.combined.buffer, body.indices.buffer, positions.buffer] });

      return;
    }
    if (job === 'surface') {
      const surface = Array.from({ length: SURFACE_LAYER_COUNT }, (_, layer) => buildSurfaceLayer(layer));
      const reply: GlbDecodeReply = { id, surface };

      self.postMessage(reply, { transfer: surface.flat().map((mip) => mip.buffer) });

      return;
    }
    const { data, target = 'rgba' } = request;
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
