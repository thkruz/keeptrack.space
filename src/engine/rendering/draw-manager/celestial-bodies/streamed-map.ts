/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2026 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import type { SolarBody } from '@app/engine/core/interfaces';
import type { mat4 } from 'gl-matrix';

/** What a streamed map needs to know to load the parts in view. */
export interface StreamedMapView {
  /** Scene axes to the screen. */
  projectionCameraMatrix: mat4;
  /** Body axes (x through the middle of the map, z north) to scene axes. */
  modelViewMatrix: mat4;
  /** Added in scene axes after the model matrix (km). */
  worldOffset: readonly [number, number, number];
}

/** A body's map in more detail than its one picture: tiles in an array texture, found through a lookup table. */
export interface StreamedMap {
  /** Tiles, one per layer. Read again before each draw: it can be replaced. */
  readonly images: WebGLTexture;
  /** One texel per tile of the finest level: layer and level of the tile to use, level 0 = none. */
  readonly table: WebGLTexture;
  /** Part of a tile's width that repeats its neighbor, on each side. */
  readonly gutter: number;
  /** Once per frame, before the body is drawn. */
  update(view: StreamedMapView): void;
}

/** Gives the streamed map of a body, or null when it has none. */
export type StreamedMapHook = (gl: WebGL2RenderingContext, name: SolarBody) => StreamedMap | null;

/** Where bodies get their streamed maps. Not a field of CelestialBody, whose type is part of the public plugin API. */
export const streamedMapSource: { hook: StreamedMapHook | null } = { hook: null };

export const STREAMED_MAP_UNIFORMS = ['uMapTiles', 'uMapTable', 'uMapGutter'] as const;

/** Level L has 2^(L+1) columns and 2^L rows of tiles. */
export const STREAMED_MAP_GLSL = `
  uniform highp sampler2DArray uMapTiles;
  uniform sampler2D uMapTable;
  uniform float uMapGutter;

  vec3 surfaceColor(vec2 uv) {
    vec3 whole = texture(sampler, uv).rgb;
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    vec2 at = vec2(fract(uv.x), clamp(uv.y, 0.0, 0.999999));
    ivec2 cells = textureSize(uMapTable, 0);
    vec2 tile = floor(texelFetch(uMapTable, min(ivec2(at * vec2(cells)), cells - 1), 0).rg * 255.0 + 0.5);
    if (tile.y == 0.0) {
      return whole;
    }
    vec2 tiles = vec2(exp2(tile.y + 1.0), exp2(tile.y));
    float inner = 1.0 - 2.0 * uMapGutter;
    return textureGrad(uMapTiles, vec3(fract(at * tiles) * inner + uMapGutter, tile.x), dx * tiles * inner, dy * tiles * inner).rgb;
  }
`;

/** A one-cell map without tiles. */
export const createEmptyMap = (gl: WebGL2RenderingContext): Pick<StreamedMap, 'images' | 'table' | 'gutter'> => {
  const images = gl.createTexture()!;
  const table = gl.createTexture()!;

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, images);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
  gl.bindTexture(gl.TEXTURE_2D, table);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return { images, table, gutter: 0 };
};
