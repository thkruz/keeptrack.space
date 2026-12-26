import { abs, atan, clamp, dot, Fn, float, floor, fract, fwidth, If, int, length, max, min, mix, normalize, pow, select, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { SurfaceClass, type SurfaceClassId } from '../mesh/surface-class';
import { SurfaceLayer } from '../mesh/surface-textures';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3 = Node<'vec3'>;
type Vec4 = Node<'vec4'>;

/** Reads one layer of the procedural detail. */
export type DetailSampler = (uv: Vec2, layer: number, level?: Float) => Vec4;

export interface SurfaceInputs {
  /** Position and normal in model space, in kilometers */
  position: Vec3;
  normal: Vec3;
  uv: Vec2;
  /** x: surface class, y: feature size in meters, z: solar cells per UV unit or 0 */
  surface: Vec4;
  /** 0 without a base picture, 1 with one, 2 when it is a small repeating pattern */
  baseMap: Float;
  detail: DetailSampler;
}

/** Variables that the surface code changes. */
export interface Surface {
  base: Vec3;
  f0: Vec3;
  metal: Float;
  rough: Float;
  /** Slope in model space to add to the normal */
  slope: Vec3;
}

/** `to.assign(value)`: the types of three.js do not know which nodes are variables. */
export const set = <T extends string>(to: Node<T>, value: Node<T>): void => {
  (to as unknown as { assign(v: Node<T>): void }).assign(value);
};

const hash12 = Fn(([p]: [Vec2]) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();

  p3.addAssign(dot(p3, p3.yzx.add(33.33)));

  return fract(p3.x.add(p3.y).mul(p3.z));
}).setLayout({ name: 'modelHash', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] }) as unknown as (p: Vec2) => Float;

/** Coverage of repeating lines. A line thinner than a pixel fades out and does not alias. */
const linesCode = Fn(([x, period, width, px]: [Float, Float, Float, Float]) => {
  const d = abs(fract(x.div(period).add(0.5)).sub(0.5)).mul(period);
  const halfWidth = max(width, px).mul(0.5).toVar();
  const cover = smoothstep(halfWidth.sub(px.mul(0.5)), halfWidth.add(px.mul(0.5)), d).oneMinus();

  return cover.mul(min(1, width.div(px))).mul(smoothstep(0.25, 0.6, px.div(period)).oneMinus());
}).setLayout({
  name: 'modelLines',
  type: 'float',
  inputs: ['x', 'period', 'width', 'px'].map((name) => ({ name, type: 'float' })),
}) as unknown as (x: Float, period: Float, width: Float, px: Float) => Float;

const lines = (x: Float, period: Float | number, width: Float | number, px: Float): Float => linesCode(x, float(period as number), float(width as number), px);

/**
 * Real-scale spacecraft surfaces, the same look as `mesh/surface-shader.ts`. Detail is projected from model space in
 * meters, so parts need no texture coordinates.
 *
 * Every branch depends on a uniform only: WebGPU rejects texture lookups and derivatives in per-pixel branches. Values used
 * by several branches are variables, or three.js would compute them inside the first branch only.
 */
export const applySurface = (s: Surface, { position, normal, uv, surface, baseMap, detail }: SurfaceInputs): void => {
  const base = s.base.toVar();
  const metal = s.metal.toVar();
  const rough = s.rough.toVar();
  const size = surface.y.toVar();
  const p = position.mul(1000).toVar();
  const dp = fwidth(p).toVar();
  const px = max(length(dp), 1e-6).toVar();
  const powered = pow(abs(normalize(normal)), vec3(6)).toVar();
  const w = powered.div(max(powered.x.add(powered.y).add(powered.z), 1e-5)).toVar();
  // The two axes in the face this part mostly points along.
  const isX = w.x.greaterThan(w.y).and(w.x.greaterThan(w.z)).toVar();
  const isY = w.y.greaterThan(w.z).toVar();
  const q = select(isX, p.zy, select(isY, p.xz, p.xy)).toVar();
  const qx = select(isX, vec3(0, 0, 1), vec3(1, 0, 0)).toVar();
  const qy = select(isX, vec3(0, 1, 0), select(isY, vec3(0, 0, 1), vec3(0, 1, 0))).toVar();
  const duv = max(fwidth(uv), vec2(1e-6)).toVar();
  const luminance = dot(base, vec3(0.2126, 0.7152, 0.0722)).toVar();
  const strongest = max(base.r, max(base.g, base.b));
  const saturation = min(base.r, min(base.g, base.b)).div(max(strongest, 1e-4)).oneMinus().toVar();

  /** Slope from three projections, and in `rs` extra roughness and shade */
  const projected = (layer: number, at: Vec3): { slope: Vec3; rs: Vec2 } => {
    const o = at.toVar();
    const a = detail(o.zy, layer).toVar();
    const b = detail(o.xz.add(0.37), layer).toVar();
    const c = detail(o.xy.add(0.71), layer).toVar();
    const rs = a.ba.mul(w.x).add(b.ba.mul(w.y)).add(c.ba.mul(w.z)).toVar();
    const sa = a.rg.mul(2).sub(1);
    const sb = b.rg.mul(2).sub(1);
    const sc = c.rg.mul(2).sub(1);
    const slope = vec3(0, sa.g, sa.r)
      .mul(w.x)
      .add(vec3(sb.r, 0, sb.g).mul(w.y))
      .add(vec3(sc.r, sc.g, 0).mul(w.z))
      .toVar();

    return { slope, rs };
  };
  const tiltBy = (tilt: Vec2): Vec3 => qx.mul(tilt.x).add(qy.mul(tilt.y));

  const foil = () => {
    const fine = projected(SurfaceLayer.FOIL, p.div(size.mul(1.3)));
    const coarse = projected(SurfaceLayer.FOIL, p.div(size.mul(5)).add(0.3));
    // The blanket is sewn down in sheets, so it swells between the seams.
    const sheet = vec2(size.mul(1.9), size.mul(1.3)).toVar();
    const cell = q.div(sheet).add(0.5).toVar();
    const seam = max(lines(q.x, sheet.x, size.mul(0.045), px), lines(q.y, sheet.y, size.mul(0.045), px)).toVar();
    // Colored or metallic film is aluminized. Pale film with neither is woven cloth.
    const film = clamp(max(smoothstep(0.25, 0.45, saturation), smoothstep(0.25, 0.5, metal)), 0, 1).toVar();
    // Amber film over aluminum is orange-gold, never green.
    const green = min(base.g, mix(base.g, base.r.mul(0.73), step(base.b, base.g.mul(0.6)).mul(step(base.g, base.r.mul(1.1))))).toVar();
    const color = vec3(base.r, green, max(base.b, green.mul(0.24))).toVar();
    const shade = mix(1, fine.rs.y.mul(0.48).add(0.76), mix(0.15, 1, film)).mul(hash12(floor(cell)).mul(0.14).add(0.93));
    const lit = mix(color, min(color.mul(1.55).add(0.05), vec3(0.95)), film)
      .mul(shade)
      .toVar();

    set(
      s.slope,
      fine.slope
        .mul(0.3)
        .add(coarse.slope.mul(0.24))
        .add(tiltBy(fract(cell).sub(0.5)).mul(0.22))
        .mul(seam.mul(0.75).oneMinus())
        .mul(mix(0.4, 1, film))
    );
    set(s.metal, film.mul(0.93));
    set(s.rough, mix(0.72, fine.rs.x.mul(0.5).add(coarse.rs.x.mul(0.15)).add(0.24), film));
    set(s.base, mix(lit, lit.mul(1.12), seam));
  };

  const cells = () => {
    const pitch = clamp(size.mul(0.12), 0.02, 0.08);
    const cellSize = vec2(pitch, pitch.mul(0.55)).toVar();
    const hasCellUv = surface.z.greaterThan(0.5);
    const at = select(hasCellUv, uv.mul(surface.z), q.div(cellSize)).toVar();
    const pxAt = select(hasCellUv, duv.mul(surface.z), vec2(px).div(cellSize)).toVar();
    const id = floor(at).toVar();
    const e = float(0.5)
      .sub(abs(fract(at).sub(0.5)))
      .toVar();
    const edgePx = max(pxAt.x, pxAt.y).toVar();
    const far = smoothstep(0.35, 1.2, edgePx).toVar();
    // Cell outline with cropped corners, and the gap around it.
    const edge = min(min(e.x, e.y).sub(0.022), e.x.add(e.y).mul(0.707).sub(0.1));
    const inside = mix(smoothstep(edgePx.mul(-0.5), edgePx.mul(0.5).add(1e-4), edge), 0.93, far).toVar();
    const bus = max(lines(at.x.add(0.25), 0.5, 0.018, pxAt.x), lines(at.y, 0.06, 0.006, pxAt.y).mul(0.45)).toVar();
    const pick = hash12(id.add(3)).toVar();
    const plain = mix(vec3(0.01, 0.016, 0.052), vec3(0.02, 0.024, 0.06), pick).mul(mix(vec3(1), base.mul(1.6), 0.35));
    // An untextured cell material in a strong color states its own: copper flexible blankets, blue or teal cells.
    const stated = smoothstep(0.76, 0.86, saturation).mul(step(baseMap, 0.5)).toVar();
    const silicon = mix(plain, base.mul(pick.mul(0.5).add(0.75)), stated);
    const color = mix(vec3(0.16, 0.13, 0.09), mix(silicon, vec3(0.34, 0.34, 0.36), bus), inside);
    const tilt = vec2(pick, hash12(id.add(17)))
      .sub(0.5)
      .mul(0.035)
      .mul(far.oneMinus());
    // A detailed cell picture made for this craft (the ISS wings) keeps its own colors and only gains the glass.
    const authored = step(0.5, baseMap).mul(step(baseMap, 1.5)).toVar();

    // Cover glass with a blue-violet anti-reflection coat. Each cell sits at its own slight angle.
    set(s.f0, mix(vec3(0.04), mix(vec3(0.034, 0.042, 0.085), vec3(0.045), stated.mul(step(base.b, base.r))), inside));
    set(s.slope, tiltBy(tilt.toVar()));
    set(s.base, mix(color, base, authored));
    set(s.metal, mix(bus.mul(0.25).mul(inside), metal, authored));
    set(s.rough, mix(mix(0.5, far.mul(0.05).add(0.085), inside), 0.16, authored));
  };

  const radiator = () => {
    const tile = clamp(size.mul(0.13), 0.02, 0.08).toVar();
    const id = floor(q.div(tile).add(0.5)).toVar();
    const gap = max(lines(q.x, tile, tile.mul(0.05), px), lines(q.y, tile, tile.mul(0.05), px));
    const fade = smoothstep(0.35, 1.1, px.div(tile)).oneMinus().toVar();
    const tilt = vec2(hash12(id), hash12(id.add(9)))
      .sub(0.5)
      .mul(0.03)
      .mul(fade)
      .toVar();
    const { slope, rs } = projected(SurfaceLayer.PAINT, p.div(0.9));
    const joint = max(lines(q.x, tile.mul(12), tile.mul(0.16), px), lines(q.y, tile.mul(9), tile.mul(0.16), px));

    set(s.slope, slope.mul(0.08).add(tiltBy(tilt)));
    set(
      s.base,
      min(base.mul(1.2), vec3(0.86))
        .mul(rs.y.mul(0.2).add(0.9))
        .mul(
          fade
            .mul(0.06)
            .mul(hash12(id.add(5)))
            .oneMinus()
        )
        .mul(float(1).sub(gap.mul(0.45)).sub(joint.mul(0.4)))
    );
    // Silvered quartz: partly a mirror, partly bright and diffuse.
    set(s.metal, float(0.42));
    set(s.rough, rs.x.mul(0.3).add(0.16).add(fade.oneMinus().mul(0.1)));
  };

  const bareMetal = () => {
    const { slope, rs } = projected(SurfaceLayer.BRUSHED, p.div(clamp(size.mul(0.8), 0.1, 0.6)));
    const bright = min(base.mul(1.45), vec3(0.92)).toVar();
    // Metal authored as near-mirror smooth was polished by hand: no brush marks.
    const polished = smoothstep(0.07, 0.1, rough).oneMinus().toVar();

    set(s.slope, slope.mul(0.09).mul(polished.oneMinus()));
    set(s.metal, mix(max(metal, 0.72), 1, polished));
    set(s.rough, mix(clamp(rough.mul(0.62).add(rs.x.mul(0.55)), 0.12, 0.8), 0.06, polished));
    set(s.base, mix(bright.mul(rs.y.mul(0.8).add(0.6)), bright, polished));
  };

  const dark = () => {
    const { slope, rs } = projected(SurfaceLayer.PAINT, p.div(clamp(size.mul(0.6), 0.1, 0.5)));
    const joint = max(lines(q.x, size.mul(2.1), size.mul(0.012), px), lines(q.y, size.mul(1.6), size.mul(0.012), px));

    set(s.slope, slope.mul(0.1));
    set(s.metal, metal.mul(0.45));
    set(s.rough, clamp(rs.x.mul(0.8).add(0.36), 0.2, 0.9));
    set(s.base, base.mul(rs.y.mul(0.8).add(0.6)).mul(joint.mul(0.5).oneMinus()));
  };

  const composite = () => {
    const weave = smoothstep(0.12, 0.34, luminance).oneMinus().toVar();
    const cloth = projected(SurfaceLayer.WEAVE, p.div(clamp(size.mul(0.35), 0.08, 0.32)));
    const coat = projected(SurfaceLayer.PAINT, p.div(clamp(size.mul(1.2), 0.2, 1.2)));

    set(s.slope, mix(coat.slope.mul(0.12), cloth.slope.mul(0.13), weave));
    set(s.metal, metal.mul(0.25));
    set(s.rough, clamp(mix(coat.rs.x.mul(0.5).add(0.5), cloth.rs.x.add(0.26), weave), 0.2, 0.9));
    set(s.base, base.mul(mix(coat.rs.y.mul(0.5).add(0.75), cloth.rs.y.mul(2), weave)));
  };

  const hull = () => {
    const { slope, rs } = projected(SurfaceLayer.STREAK, p.div(vec3(2.4, 7, 2.4)));
    // Stages are built along Y: ring welds, and joints that run the length of the stage.
    const around = atan(p.x, p.z).mul(0.15915494).toVar();
    const turn = max(length(p.xz), 0.05).mul(6.2831853).toVar();
    const ring = lines(p.y, size.mul(2.2), 0.02, max(dp.y, 1e-6));
    const joint = lines(around.mul(turn), turn.div(6), 0.014, max(length(dp.xz), 1e-6));
    const side = w.y.oneMinus().toVar();
    const bay = hash12(vec2(floor(p.y.div(size.mul(2.2)).add(0.5)), floor(around.mul(6).add(0.5))));

    set(s.slope, slope.mul(0.1));
    set(s.metal, metal.mul(0.4));
    set(s.rough, clamp(rs.x.mul(0.7).add(0.42), 0.3, 0.9));
    set(s.base, base.mul(rs.y.add(0.5)).mul(bay.mul(0.09).mul(side).add(0.94)).mul(max(ring, joint).mul(side).mul(0.42).oneMinus()));
  };

  const nozzle = () => {
    const { slope, rs } = projected(SurfaceLayer.BRUSHED, p.yxz.div(clamp(size, 0.2, 0.8)));
    const cloud = projected(SurfaceLayer.CLOUD, p.div(clamp(size.mul(4), 0.6, 4)));
    // Oxide colors left by heat: straw, then violet, then blue.
    const heat = smoothstep(0.25, 0.75, cloud.rs.y.add(sin(p.y.mul(9).div(max(size, 0.2))).mul(0.12))).toVar();
    const oxide = mix(mix(vec3(1.25, 1, 0.72), vec3(1, 0.8, 0.95), smoothstep(0.25, 0.6, heat)), vec3(0.72, 0.86, 1.22), smoothstep(0.6, 1, heat));

    set(s.slope, slope.mul(0.12));
    set(s.metal, float(0.85));
    set(s.rough, clamp(rs.x.mul(0.6).add(0.3), 0.2, 0.8));
    set(s.base, min(base.mul(1.5).add(0.06).mul(oxide), vec3(0.8)).mul(rs.y.mul(0.8).add(0.6)));
  };

  const optic = () => {
    set(s.metal, float(0));
    set(s.rough, float(0.05));
    set(s.base, base.mul(0.35));
    set(s.f0, vec3(0.075, 0.05, 0.095));
  };

  const mesh = () => {
    const knit = projected(SurfaceLayer.WEAVE, p.div(0.12));
    const fold = projected(SurfaceLayer.FOIL, p.div(size.mul(3)));

    set(s.slope, knit.slope.mul(0.3).add(fold.slope.mul(0.05)));
    set(s.metal, float(0.9));
    set(s.rough, clamp(knit.rs.x.mul(0.4).add(0.38), 0.3, 0.8));
    set(s.base, min(base.mul(1.35), vec3(0.9)).mul(knit.rs.y.add(0.5)));
  };

  /** Painted panels, and anything not recognized */
  const paint = () => {
    const isPaint = float(kind.equal(SurfaceClass.PAINT)).toVar();
    const { slope, rs } = projected(SurfaceLayer.PAINT, p.div(clamp(size.mul(1.6), 0.2, 1.5)));
    const panel = vec2(size.mul(2.3), size.mul(1.7)).toVar();
    const jointWidth = clamp(size.mul(0.014), 0.0012, 0.008).toVar();
    const toJoint = abs(fract(q.div(panel).add(0.5)).sub(0.5))
      .mul(panel)
      .toVar();
    const joint = max(lines(q.x, panel.x, jointWidth, px), lines(q.y, panel.y, jointWidth, px)).mul(isPaint);
    // Fasteners in a row on each side of a joint.
    const pitch = clamp(size.mul(0.3), 0.02, 0.2).toVar();
    const head = pitch.mul(0.075).toVar();
    const along = abs(fract(q.div(pitch)).sub(0.5))
      .mul(pitch)
      .toVar();
    const inset = pitch.mul(0.2);
    const dist = min(length(vec2(toJoint.x.sub(inset), along.y)), length(vec2(toJoint.y.sub(inset), along.x)));
    const bolt = smoothstep(head.sub(px), head.add(px), dist)
      .oneMinus()
      .mul(min(1, head.div(px)))
      .mul(smoothstep(0.1, 0.3, px.div(pitch)).oneMinus())
      .mul(isPaint)
      .toVar();
    const sheet = hash12(floor(q.div(panel).add(0.5)));

    set(s.slope, slope.mul(0.1));
    set(s.metal, mix(metal.mul(0.6), 0.7, bolt.mul(0.5)));
    set(s.rough, clamp(mix(rough.mul(0.62).add(rs.x.mul(0.7)), 0.35, bolt), 0.22, 0.95));
    set(
      s.base,
      base
        .mul(rs.y.mul(0.64).add(0.68))
        .mul(mix(1, sheet.mul(0.1).add(0.94), isPaint))
        .mul(joint.mul(0.45).oneMinus())
        .mul(bolt.mul(0.12).oneMinus())
    );
  };

  const kind = int(surface.x.add(0.5)).toVar();
  const looks: [SurfaceClassId, () => void][] = [
    [SurfaceClass.FOIL, foil],
    [SurfaceClass.CELL, cells],
    [SurfaceClass.RADIATOR, radiator],
    [SurfaceClass.METAL, bareMetal],
    [SurfaceClass.DARK, dark],
    [SurfaceClass.COMPOSITE, composite],
    [SurfaceClass.HULL, hull],
    [SurfaceClass.NOZZLE, nozzle],
    [SurfaceClass.OPTIC, optic],
    [SurfaceClass.MESH, mesh],
  ];
  let branch = If(kind.equal(looks[0][0]), looks[0][1]);

  for (const [id, look] of looks.slice(1)) {
    branch = branch.ElseIf(kind.equal(id), look);
  }
  branch.Else(paint);
};
