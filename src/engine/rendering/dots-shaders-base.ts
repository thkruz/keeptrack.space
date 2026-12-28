import type { EngineSettings } from '@app/engine/core/engine-settings';
import type { DeepReadonly } from '@app/engine/utils/deep-readonly';
import { glsl } from '../utils/development/formatter';
import { BODY_GLYPH_WORDS, BodyGlyph } from './body-glyph';

/**
 * Rendering style for the core satellite dot, selected live via the
 * `u_dotStyle` uniform (settingsManager.satShader.dotStyle).
 */
export enum DotStyle {
  /** Legacy soft-edged glow (default) */
  SoftGlow = 0,
  /** Crisp anti-aliased solid disc */
  Disc = 1,
  /** Hollow ring / donut */
  Ring = 2,
  /** Diamond (rotated square) */
  Diamond = 3,
  /** Axis-aligned square */
  Square = 4,
}

/**
 * Per-dot status codes stored in the DotsManager size buffer (Int8Array).
 * The vertex shaders only care that any status >= 0.5 renders at star size
 * (so all legacy `a_size >= 0.5` checks keep working); the fragment shaders
 * use the exact code to draw identification markers around the dot.
 */
export enum DotStatus {
  /** Regular dot, distance-based sizing */
  None = 0,
  /** Plain big dot (planets) - no marker */
  Big = 1,
  /** Search result / current group member - thin ring */
  Searched = 2,
  /** Currently selected object - reticle */
  Selected = 3,
  /** Currently hovered object - halo */
  Hover = 4,
}

/** Compatibility helper exported through the rendering plugin API. */
export const createDotStyleGlsl = (settings: DeepReadonly<EngineSettings>): string => glsl`
    // Anti-aliasing half-width: ~1 screen pixel in sprite-normalized units
    float ktAa(float pointSize) {
      return clamp(2.0 / max(pointSize, 1.0), 0.02, 0.3);
    }

    // Legacy soft-glow falloff
    float ktSoftAlpha(vec2 p) {
      float r = (${settings.satShader.blurFactor1} - min(abs(length(p)), 1.0));
      return clamp(2.0 * r + ${settings.satShader.blurFactor2}, 0.0, 1.0);
    }

    float ktDiscAlpha(vec2 p, float radius, float aa) {
      return 1.0 - smoothstep(radius - aa, radius + aa, length(p));
    }

    float ktRingAlpha(vec2 p, float radius, float halfWidth, float aa) {
      float d = abs(length(p) - radius) - halfWidth;
      return 1.0 - smoothstep(-aa, aa, d);
    }

    float ktDiamondAlpha(vec2 p, float size, float aa) {
      float d = (abs(p.x) + abs(p.y)) - size;
      return 1.0 - smoothstep(-aa, aa, d);
    }

    float ktSquareAlpha(vec2 p, float size, float aa) {
      vec2 d2 = abs(p) - vec2(size);
      float d = max(d2.x, d2.y);
      return 1.0 - smoothstep(-aa, aa, d);
    }

    // ---------------------------------------------------------------------
    // Solar-system body glyphs. Each stands in for a body too small to see at
    // this range, and the SHAPE says what kind of thing it is (see BodyGlyph in
    // body-glyph.ts) - color alone cannot, since the dot is already tinted with
    // the body's own color. All return 0..1 coverage over the point sprite and
    // are drawn at "scale", which shrinks when a status marker rings the dot.
    // ---------------------------------------------------------------------

    // Saturn: opaque disc + tilted elliptical ring whose "ears" reach past the
    // disc left/right, exactly like the classic icon.
    float ktRingedAlpha(vec2 p, float scale, float aa) {
      float disc = ktDiscAlpha(p, 0.5 * scale, aa);

      // Rotate 30 degrees, then squash y 3x so the ring becomes an ellipse
      // whose ears reach past the disc while its minor axis hides behind it
      float c = 0.8660254;
      float s = 0.5;
      vec2 q = vec2(c * p.x - s * p.y, (s * p.x + c * p.y) * 3.0);
      // Stretched-space distance overestimates near the minor axis, so widen
      // the AA window (2x) as a compromise between the 1x and 3x gradients
      float ring = 1.0 - smoothstep(-2.0 * aa, 2.0 * aa, abs(length(q) - 0.86 * scale) - 0.09 * scale);

      return max(disc, ring);
    }

    // Terrestrial planet: a plain solid disc. The baseline every other glyph
    // is read against, and the only one with no decoration at all.
    float ktTerrestrialAlpha(vec2 p, float scale, float aa) {
      return ktDiscAlpha(p, 0.62 * scale, aa);
    }

    // Gas giant: a fatter disc with two belts cut out of it. The bands wash out
    // into a plain disc once the sprite is small enough that the AA width
    // swallows them, which is the right way for this to degrade.
    float ktGasGiantAlpha(vec2 p, float scale, float aa) {
      float disc = ktDiscAlpha(p, 0.72 * scale, aa);
      float upper = 1.0 - smoothstep(0.06 * scale - aa, 0.06 * scale + aa, abs(p.y - 0.24 * scale));
      float lower = 1.0 - smoothstep(0.05 * scale - aa, 0.05 * scale + aa, abs(p.y + 0.30 * scale));

      return disc * (1.0 - max(upper, lower));
    }

    // Ice giant: a smaller disc inside an UPRIGHT ring. Uranus' rings really do
    // stand on end, and the 90 degree difference from Saturn's tilt is what
    // separates the two glyphs at a glance.
    float ktIceGiantAlpha(vec2 p, float scale, float aa) {
      float disc = ktDiscAlpha(p, 0.46 * scale, aa);
      // Squash x 3x: the ellipse's long axis is now vertical
      vec2 q = vec2(p.x * 3.0, p.y);
      float ring = 1.0 - smoothstep(-2.0 * aa, 2.0 * aa, abs(length(q) - 0.86 * scale) - 0.09 * scale);

      return max(disc, ring);
    }

    // Dwarf planet: a small disc inside a broken ring - a body that did not
    // clear its neighbourhood. The dashes keep it from reading as the solid
    // search ring, and the core's smaller radius survives even when the dashes
    // blur away at tiny sprite sizes.
    float ktDwarfPlanetAlpha(vec2 p, float scale, float aa) {
      float core = ktDiscAlpha(p, 0.40 * scale, aa);
      float ring = ktRingAlpha(p, 0.80 * scale, 0.07 * scale, aa);
      // 8 segments, 50% duty
      float dash = step(0.5, fract(atan(p.y, p.x) * 4.0 / 3.14159265));

      return max(core, ring * dash);
    }

    // Moon: a crescent, cut by an offset disc.
    float ktMoonAlpha(vec2 p, float scale, float aa) {
      float disc = ktDiscAlpha(p, 0.66 * scale, aa);
      float bite = ktDiscAlpha(p - vec2(0.34 * scale, 0.12 * scale), 0.60 * scale, aa);

      return clamp(disc - bite, 0.0, 1.0);
    }

    // Asteroid: a rock. A disc whose radius wobbles with angle, so it is lumpy
    // and obviously not a planet even when it is only a few pixels across.
    float ktAsteroidAlpha(vec2 p, float scale, float aa) {
      float a = atan(p.y, p.x);
      float r = 0.58 * scale * (1.0 + 0.22 * cos(3.0 * a + 0.8) + 0.12 * cos(5.0 * a - 1.7));

      return 1.0 - smoothstep(r - aa, r + aa, length(p));
    }

    // Deep-space probe: a bus with two solar panels. These share the body dot
    // block but are spacecraft, and at Voyager's range the alternative is a dot
    // indistinguishable from a star.
    float ktSpacecraftAlpha(vec2 p, float scale, float aa) {
      vec2 a = abs(p);
      float bus = ktSquareAlpha(p, 0.30 * scale, aa);
      float panels =
        (1.0 - smoothstep(0.15 * scale - aa, 0.15 * scale + aa, a.y)) *
        (1.0 - smoothstep(0.92 * scale - aa, 0.92 * scale + aa, a.x));

      return max(bus, panels);
    }

    // Dispatch on the packed BodyGlyph class. Unknown classes fall back to the
    // terrestrial disc rather than vanishing.
    float ktBodyGlyphAlpha(int glyph, vec2 p, float scale, float pointSize) {
      float aa = ktAa(pointSize);

      if (glyph == ${BodyGlyph.GasGiant}) {
        return ktGasGiantAlpha(p, scale, aa);
      } else if (glyph == ${BodyGlyph.IceGiant}) {
        return ktIceGiantAlpha(p, scale, aa);
      } else if (glyph == ${BodyGlyph.Ringed}) {
        return ktRingedAlpha(p, scale, aa);
      } else if (glyph == ${BodyGlyph.DwarfPlanet}) {
        return ktDwarfPlanetAlpha(p, scale, aa);
      } else if (glyph == ${BodyGlyph.Moon}) {
        return ktMoonAlpha(p, scale, aa);
      } else if (glyph == ${BodyGlyph.Asteroid}) {
        return ktAsteroidAlpha(p, scale, aa);
      } else if (glyph == ${BodyGlyph.Spacecraft}) {
        return ktSpacecraftAlpha(p, scale, aa);
      }

      return ktTerrestrialAlpha(p, scale, aa);
    }

    // Core dot coverage for the active style. scale < 1 shrinks the core to
    // leave room for a status marker band around it.
    float ktShapeAlpha(int style, vec2 p, float scale, float pointSize) {
      float aa = ktAa(pointSize);

      if (style == ${DotStyle.Disc}) {
        return ktDiscAlpha(p, 0.85 * scale, aa);
      } else if (style == ${DotStyle.Ring}) {
        return ktRingAlpha(p, 0.62 * scale, 0.17 * scale, aa);
      } else if (style == ${DotStyle.Diamond}) {
        return ktDiamondAlpha(p, 0.9 * scale, aa);
      } else if (style == ${DotStyle.Square}) {
        return ktSquareAlpha(p, 0.68 * scale, aa);
      }

      return ktSoftAlpha(p / max(scale, 0.001));
    }

    // Identification marker coverage for a status code (see DotStatus in TS):
    // searched -> thin ring, selected -> reticle (ring + cardinal ticks),
    // hover -> soft halo. Statuses None/Big return 0.
    float ktMarkerAlpha(float status, vec2 p, float pointSize) {
      float aa = ktAa(pointSize);

      if (status > ${DotStatus.Hover - 0.5}) {
        float d = abs(length(p) - 0.78);
        return (1.0 - smoothstep(0.0, 0.3, d)) * 0.85;
      } else if (status > ${DotStatus.Selected - 0.5}) {
        float ring = ktRingAlpha(p, 0.82, 0.05, aa);
        vec2 a = abs(p);
        float tickX = (1.0 - smoothstep(0.08 - aa, 0.08 + aa, a.y)) * step(0.6, a.x);
        float tickY = (1.0 - smoothstep(0.08 - aa, 0.08 + aa, a.x)) * step(0.6, a.y);
        return max(ring, max(tickX, tickY));
      } else if (status > ${DotStatus.Searched - 0.5}) {
        return ktRingAlpha(p, 0.84, 0.05, aa);
      }

      return 0.0;
    }
    `;

/** GLSL lookup retained for plugins using the public rendering API. */
export const createBodyGlyphLookupGlsl = (): string => glsl`
    uniform int u_bodyGlyph[${BODY_GLYPH_WORDS}];

    // The BodyGlyph class for a slot in the body block (gl_VertexID - u_planetIdx1), or
    // BodyGlyph.None for anything outside it. Four bits per body, eight bodies per word.
    int ktBodyGlyphAt(int slot) {
      if (slot < 0 || slot >= ${BODY_GLYPH_WORDS * 8}) {
        return ${BodyGlyph.None};
      }

      return (u_bodyGlyph[slot >> 3] >> ((slot & 7) * 4)) & 15;
    }
    `;
