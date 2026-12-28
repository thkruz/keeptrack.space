import type { DrawingSize } from '@app/engine/rendering/graphics-device';
import { BufferGeometry, GeometryParams } from './buffer-geometry';

export class FlatGeometry extends BufferGeometry {
  /**
   * Some objects don't need texture mapping
   */
  isSkipTexture: boolean;
  constructor(surface: DrawingSize, { attributes }: GeometryParams) {
    super({
      type: 'FlatGeometry',
      attributes,
    });
    const { drawingBufferWidth: w, drawingBufferHeight: h } = surface;
    // Interleaved pixel coordinates and UVs, indexed in the original triangle order.
    this.setVertices([0, 0, 0, 0, w, 0, 1, 0, 0, h, 0, 1, w, h, 1, 1]);
    this.setIndices([0, 1, 2, 2, 1, 3]);
  }
}
