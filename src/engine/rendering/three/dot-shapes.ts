/** Outlines of the dots, their markers and the solar-system glyphs. A port of `createDotStyleGlsl` in dots-shaders-base.ts. */
import { BodyGlyph } from '@app/engine/rendering/body-glyph';
import { DotStatus, DotStyle } from '@app/engine/rendering/dots-shaders-base';
import { abs, atan, clamp, cos, float, fract, If, int, length, max, min, smoothstep, step, vec2 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { DotShape } from './dot-types';

type FloatNode = THREE.Node<'float'>;
type Vec2Node = THREE.Node<'vec2'>;

/** 1 where `value` is below `edge`, with a soft step */
const below = (edge: FloatNode, soft: FloatNode, value: FloatNode): FloatNode => float(1).sub(smoothstep(edge.sub(soft), edge.add(soft), value));

const disc = (p: Vec2Node, radius: FloatNode, soft: FloatNode): FloatNode => below(radius, soft, length(p));

const ring = (p: Vec2Node, radius: FloatNode, halfWidth: FloatNode, soft: FloatNode): FloatNode => below(halfWidth, soft, abs(length(p).sub(radius)));

const square = (p: Vec2Node, size: FloatNode, soft: FloatNode): FloatNode => below(size, soft, max(abs(p.x), abs(p.y)));

/** About one pixel, in units of half a dot */
const softEdge = (pixels: FloatNode): FloatNode => clamp(float(2).div(max(pixels, 1)), 0.02, 0.3);

export const softDot = (p: Vec2Node, { blurFactor1, blurFactor2 }: DotShape): FloatNode =>
  clamp(
    float(blurFactor1)
      .sub(min(length(p), 1))
      .mul(2)
      .add(blurFactor2),
    0,
    1
  );

/** @param scale below 1 leaves room for a marker around the dot */
export const styledDot = (style: number, p: Vec2Node, scale: FloatNode, pixels: FloatNode, shape: DotShape): FloatNode => {
  const soft = softEdge(pixels);

  switch (style) {
    case DotStyle.Disc:
      return disc(p, scale.mul(0.85), soft);
    case DotStyle.Ring:
      return ring(p, scale.mul(0.62), scale.mul(0.17), soft);
    case DotStyle.Diamond:
      return below(scale.mul(0.9), soft, abs(p.x).add(abs(p.y)));
    case DotStyle.Square:
      return square(p, scale.mul(0.68), soft);
    default:
      return softDot(p.div(scale), shape);
  }
};

/** Call inside a TSL `Fn`. */
export const bodyGlyph = (glyph: FloatNode, p: Vec2Node, scale: FloatNode, pixels: FloatNode): FloatNode => {
  const soft = softEdge(pixels).toVar();
  const kind = int(glyph.add(0.5)).toVar();
  const alpha = disc(p, scale.mul(0.62), soft).toVar();
  const ellipse = (q: Vec2Node) => below(scale.mul(0.09), soft.mul(2), abs(length(q).sub(scale.mul(0.86))));

  If(kind.equal(BodyGlyph.GasGiant), () => {
    const upper = below(scale.mul(0.06), soft, abs(p.y.sub(scale.mul(0.24))));
    const lower = below(scale.mul(0.05), soft, abs(p.y.add(scale.mul(0.3))));

    alpha.assign(disc(p, scale.mul(0.72), soft).mul(float(1).sub(max(upper, lower))));
  })
    .ElseIf(kind.equal(BodyGlyph.IceGiant), () => {
      alpha.assign(max(disc(p, scale.mul(0.46), soft), ellipse(vec2(p.x.mul(3), p.y))));
    })
    .ElseIf(kind.equal(BodyGlyph.Ringed), () => {
      const turned = vec2(p.x.mul(0.8660254).sub(p.y.mul(0.5)), p.x.mul(0.5).add(p.y.mul(0.8660254)).mul(3));

      alpha.assign(max(disc(p, scale.mul(0.5), soft), ellipse(turned)));
    })
    .ElseIf(kind.equal(BodyGlyph.DwarfPlanet), () => {
      const dash = step(0.5, fract(atan(p.y, p.x).mul(4 / Math.PI)));

      alpha.assign(max(disc(p, scale.mul(0.4), soft), ring(p, scale.mul(0.8), scale.mul(0.07), soft).mul(dash)));
    })
    .ElseIf(kind.equal(BodyGlyph.Moon), () => {
      const bite = disc(p.sub(vec2(scale.mul(0.34), scale.mul(0.12))), scale.mul(0.6), soft);

      alpha.assign(clamp(disc(p, scale.mul(0.66), soft).sub(bite), 0, 1));
    })
    .ElseIf(kind.equal(BodyGlyph.Asteroid), () => {
      const angle = atan(p.y, p.x).toVar();
      const bumps = cos(angle.mul(3).add(0.8))
        .mul(0.22)
        .add(cos(angle.mul(5).sub(1.7)).mul(0.12));

      alpha.assign(disc(p, scale.mul(0.58).mul(bumps.add(1)), soft));
    })
    .ElseIf(kind.equal(BodyGlyph.Spacecraft), () => {
      const panels = below(scale.mul(0.15), soft, abs(p.y)).mul(below(scale.mul(0.92), soft, abs(p.x)));

      alpha.assign(max(square(p, scale.mul(0.3), soft), panels));
    });

  return alpha;
};

/** Ring around a search result, sight around the selected dot, glow around the hovered one. Call inside a TSL `Fn`. */
export const statusMarker = (status: FloatNode, p: Vec2Node, pixels: FloatNode): FloatNode => {
  const soft = softEdge(pixels).toVar();
  const alpha = float(0).toVar();

  If(status.greaterThan(DotStatus.Hover - 0.5), () => {
    alpha.assign(
      float(1)
        .sub(smoothstep(0, 0.3, abs(length(p).sub(0.78))))
        .mul(0.85)
    );
  })
    .ElseIf(status.greaterThan(DotStatus.Selected - 0.5), () => {
      const a = abs(p).toVar();
      const tickX = below(float(0.08), soft, a.y).mul(step(0.6, a.x));
      const tickY = below(float(0.08), soft, a.x).mul(step(0.6, a.y));

      alpha.assign(max(ring(p, float(0.82), float(0.05), soft), max(tickX, tickY)));
    })
    .ElseIf(status.greaterThan(DotStatus.Searched - 0.5), () => {
      alpha.assign(ring(p, float(0.84), float(0.05), soft));
    });

  return alpha;
};
