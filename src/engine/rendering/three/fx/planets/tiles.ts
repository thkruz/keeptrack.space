import { clamp, dFdx, dFdy, exp2, float, floor, fract, int, ivec2, min, select, vec2, vec4 } from 'three/tsl';
import type { Float, Vec2, Vec4 } from '../pass';
import type { PlanetPicture } from './nodes';

/**
 * A map of the whole body in tiles of several sizes. At zoom z the body is 2^(z + 1) tiles around and 2^z from pole to
 * pole. The table has one texel for each part of the body: red is the layer of its tile, green is the zoom of the tile,
 * and 0 there means that no tile is loaded (both 0 to 255).
 */
export interface PlanetTiles {
  /** Array texture with one tile in each layer */
  tiles: PlanetPicture;
  table: PlanetPicture;
  /** Border around each tile that repeats its neighbors, as a share of the tile */
  gutter: Float;
  /** Added to the layer of the table, for a second set of tiles in the same array */
  layersUp?: Float;
}

/** The tile at `uv`. Alpha is 0 where none is loaded. */
export const planetTileAt = ({ tiles: pictures, table, gutter, layersUp = float(0) }: PlanetTiles, uv: Vec2): Vec4 => {
  const at = vec2(fract(uv.x), clamp(uv.y, 0, 0.999999)).toVar();
  const cells = ivec2(table.size(int(0) as never)).toVar();
  const texel = ivec2(min(floor(at.mul(vec2(cells))), vec2(cells).sub(1)) as unknown as Vec2);
  const tile = floor(
    table
      .load(texel as never)
      .rg.mul(255)
      .add(0.5)
  ).toVar();
  const tiles = vec2(exp2(tile.y.add(1)), exp2(tile.y)).toVar();
  const inner = float(1).sub(gutter.mul(2)).toVar();
  const picture = pictures
    .sample(fract(at.mul(tiles)).mul(inner).add(gutter) as unknown as Vec2)
    .depth(int(tile.x.add(layersUp)) as never)
    .grad(dFdx(uv).mul(tiles).mul(inner) as unknown as Vec2, dFdy(uv).mul(tiles).mul(inner) as unknown as Vec2);

  return select(tile.y.equal(0), vec4(0), vec4(picture.rgb, 1)) as unknown as Vec4;
};
