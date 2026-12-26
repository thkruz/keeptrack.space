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

/** Tiles of a map in an array texture, found through a lookup table. */
export interface TileTextures {
  /** Tiles, one per layer. Read again before each draw: it can be replaced. */
  readonly images: WebGLTexture;
  /** One texel per tile of the finest level: layer and level of the tile to use, level 0 = none. */
  readonly table: WebGLTexture;
  /** Part of a tile's width that repeats its neighbor, on each side. */
  readonly gutter: number;
}

/** A body's map in more detail than its one picture. */
export interface StreamedMap {
  /** Null when only the slopes have tiles. */
  readonly color: TileTextures | null;
  /**
   * Slopes of the ground, or null for none. They can share the tiles of the color (the Moon), some layers above it, or have
   * tiles of their own with another size and other levels.
   */
  readonly slopes: (TileTextures & { readonly layersUp: number }) | null;
  /** Once per frame, before the body is drawn. */
  update(view: StreamedMapView): void;
}

/** Gives the streamed map of a body, or null when it has none. */
export type StreamedMapHook = (gl: WebGL2RenderingContext, name: SolarBody) => StreamedMap | null;

/** Where bodies get their streamed maps. Not a field of CelestialBody, whose type is part of the public plugin API. */
export const streamedMapSource: { hook: StreamedMapHook | null } = { hook: null };

export const STREAMED_MAP_UNIFORMS = ['uMapTiles', 'uMapTable', 'uMapGutter'] as const;
/** Also needed by a body that has slopes. */
export const STREAMED_SLOPE_UNIFORMS = ['uSlopeTiles', 'uSlopeTable', 'uSlopeGutter', 'uSlopeLayer'] as const;

/**
 * GLSL `vec4 <name>(vec2 uv, float layersUp)`: the tile there; alpha is 0 where none is loaded. Reads the uniforms
 * `<prefix>Tiles`, `<prefix>Table` and `<prefix>Gutter`. Level L has 2^(L+1) columns and 2^L rows of tiles.
 */
const tileLookupGlsl = (name: string, prefix: string): string => `
  uniform highp sampler2DArray ${prefix}Tiles;
  uniform sampler2D ${prefix}Table;
  uniform float ${prefix}Gutter;

  vec4 ${name}(vec2 uv, float layersUp) {
    vec2 dx = dFdx(uv);
    vec2 dy = dFdy(uv);
    vec2 at = vec2(fract(uv.x), clamp(uv.y, 0.0, 0.999999));
    ivec2 cells = textureSize(${prefix}Table, 0);
    vec2 tile = floor(texelFetch(${prefix}Table, min(ivec2(at * vec2(cells)), cells - 1), 0).rg * 255.0 + 0.5);
    if (tile.y == 0.0) {
      return vec4(0.0);
    }
    vec2 tiles = vec2(exp2(tile.y + 1.0), exp2(tile.y));
    float inner = 1.0 - 2.0 * ${prefix}Gutter;
    return vec4(textureGrad(${prefix}Tiles, vec3(fract(at * tiles) * inner + ${prefix}Gutter, tile.x + layersUp), dx * tiles * inner, dy * tiles * inner).rgb, 1.0);
  }
`;

const colorGlsl = (tileRgb: string): string => `${tileLookupGlsl('colorTile', 'uMap')}
  // Where the picture is half transparent nothing was photographed, or only a shadow. Tiles are black there, the picture has an even tone.
  vec3 surfaceColor(vec2 uv) {
    vec4 whole = texture(sampler, uv);
    vec4 tile = colorTile(uv, 0.0);
    return mix(whole.rgb, ${tileRgb}, tile.a * smoothstep(0.6, 0.95, whole.a));
  }
`;

export const STREAMED_MAP_GLSL = colorGlsl('tile.rgb');

/** For gray tiles of a body whose color was measured in less detail: the picture has the color. */
export const STREAMED_GRAY_MAP_GLSL = `
  vec3 colorOf(vec3 picture) {
    float gray = dot(picture, vec3(0.2126, 0.7152, 0.0722));
    // In near black the color is only rounding.
    return mix(vec3(1.0), picture / max(gray, 0.02), smoothstep(0.02, 0.1, gray));
  }
${colorGlsl('tile.rgb * colorOf(texture(sampler, uv, 2.0).rgb)')}`;

const PICTURE_SLOPE = `
  // Gray picture of slopes (height over distance, -0.5 to 0.5): toward east in the upper half, toward north in the lower.
  vec2 pictureSlope(vec2 uv) {
    vec2 east = vec2(uv.x, clamp(uv.y, 0.001, 0.999) * 0.5);
    return vec2(texture(bumpMap, east).r, texture(bumpMap, east + vec2(0.0, 0.5)).r) - 0.5;
  }
`;

/** Slope of the ground (height over distance, toward east and north) from the picture of slopes. */
export const SLOPE_GLSL = `${PICTURE_SLOPE}
  vec2 surfaceSlope(vec2 uv) { return pictureSlope(uv); }
`;

/** The same, in more detail where tiles are loaded. */
export const STREAMED_SLOPE_GLSL = `${PICTURE_SLOPE}
  ${tileLookupGlsl('slopeTile', 'uSlope')}
  uniform float uSlopeLayer;

  // Tiles hold red toward east, green toward north, as sign * sqrt(slope) from 0 to 1; see make_planet_tiles.py.
  vec2 decodeSlope(vec2 stored) {
    vec2 root = stored * 2.0 - 1.0;
    return root * abs(root);
  }

  vec2 surfaceSlope(vec2 uv) {
    vec4 tile = slopeTile(uv, uSlopeLayer);
    return mix(pictureSlope(uv), decodeSlope(tile.rg), tile.a);
  }
`;

/** Stands in for tiles that a body does not have: a table of one cell without a tile. */
export const createEmptyTiles = (gl: WebGL2RenderingContext): TileTextures => {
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
