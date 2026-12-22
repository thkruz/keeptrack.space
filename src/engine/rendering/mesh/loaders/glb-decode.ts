import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { computeMeshBounds, type MeshBounds } from '../mesh-bounds';
import { type ParsedGlb, parseGlb } from './glb-parser';

export interface DecodedGlb extends ParsedGlb {
  bounds: MeshBounds;
}

/** Worker-only runtime entry: decompression, scene flattening and bounds never block the UI. */
export async function decodeGlb(data: ArrayBuffer): Promise<DecodedGlb> {
  if (MeshoptDecoder.supported) {
    await MeshoptDecoder.ready;
  }
  const mesh = parseGlb(data, MeshoptDecoder.supported ? MeshoptDecoder.decodeGltfBuffer : undefined);

  return { ...mesh, bounds: computeMeshBounds(mesh.positions, 1) };
}
