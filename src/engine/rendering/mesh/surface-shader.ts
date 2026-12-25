import { SurfaceClass } from './surface-class';
import { SurfaceLayer } from './surface-textures';

const f = (value: number): string => value.toFixed(1);

/**
 * Real-scale spacecraft surfaces. Detail is projected from object space in metres, so parts need no texture coordinates.
 *
 * Every branch depends on a uniform only: WebGPU rejects texture lookups and derivatives in per-pixel branches.
 */
export const SURFACE_SHADER = `
uniform mat3 uNormalMatrix;
/** x: surface class, y: feature size in metres, z: solar cells per UV unit or 0, w: 1 when detail is ready. */
uniform vec4 uSurface;
uniform highp sampler2DArray uSurfaceDetail;

struct Surface {
  vec3 base;
  vec3 f0;
  float metal;
  float rough;
  /** Object-space slope to add to the normal. */
  vec3 slope;
};

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
/** Coverage of repeating lines. A line thinner than a pixel fades out and does not alias. */
float lines(float x, float period, float width, float px) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float halfWidth = max(width, px) * 0.5;
  float cover = 1.0 - smoothstep(halfWidth - px * 0.5, halfWidth + px * 0.5, d);
  return cover * min(1.0, width / px) * (1.0 - smoothstep(0.25, 0.6, px / period));
}
vec3 axisWeights() {
  vec3 w = pow(abs(normalize(vModelNormal)), vec3(6.0));
  return w / max(w.x + w.y + w.z, 1e-5);
}
/** Object-space slope in xyz from three projections; rs receives extra roughness and shade. */
vec3 projected(float layer, vec3 p, vec3 w, out vec2 rs) {
  vec4 a = texture(uSurfaceDetail, vec3(p.zy, layer));
  vec4 b = texture(uSurfaceDetail, vec3(p.xz + 0.37, layer));
  vec4 c = texture(uSurfaceDetail, vec3(p.xy + 0.71, layer));
  rs = a.ba * w.x + b.ba * w.y + c.ba * w.z;
  a = a * 2.0 - 1.0; b = b * 2.0 - 1.0; c = c * 2.0 - 1.0;
  return vec3(0.0, a.g, a.r) * w.x + vec3(b.r, 0.0, b.g) * w.y + vec3(c.r, c.g, 0.0) * w.z;
}

Surface applySurface(vec3 base, float metal, float rough) {
  Surface s = Surface(base, vec3(0.04), metal, rough, vec3(0.0));
  int kind = int(uSurface.x + 0.5);
  float size = uSurface.y;
  // Model space is kilometres.
  vec3 p = vModelPos * 1000.0;
  vec3 dp = fwidth(p);
  float px = max(length(dp), 1e-6);
  vec3 w = axisWeights();
  // The two axes in the face this part mostly points along.
  vec2 q = w.x > w.y && w.x > w.z ? p.zy : (w.y > w.z ? p.xz : p.xy);
  vec3 qx = w.x > w.y && w.x > w.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 qy = w.x > w.y && w.x > w.z ? vec3(0.0, 1.0, 0.0) : (w.y > w.z ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0));
  vec2 duv = max(fwidth(vTextureCoord), vec2(1e-6));
  float luminance = dot(base, vec3(0.2126, 0.7152, 0.0722));
  vec2 rs = vec2(0.0, 0.5);
  vec2 rs2 = vec2(0.0, 0.5);

  if (kind == ${SurfaceClass.FOIL}) {
    s.slope = projected(${f(SurfaceLayer.FOIL)}, p / (size * 1.3), w, rs) * 0.3;
    s.slope += projected(${f(SurfaceLayer.FOIL)}, p / (size * 5.0) + 0.3, w, rs2) * 0.24;
    // The blanket is sewn down in sheets, so it swells between the seams.
    vec2 sheet = vec2(size * 1.9, size * 1.3);
    vec2 cell = q / sheet + 0.5;
    s.slope += (qx * (fract(cell.x) - 0.5) + qy * (fract(cell.y) - 0.5)) * 0.22;
    float seam = max(lines(q.x, sheet.x, size * 0.045, px), lines(q.y, sheet.y, size * 0.045, px));
    s.slope *= 1.0 - 0.75 * seam;
    float saturation = 1.0 - min(base.r, min(base.g, base.b)) / max(max(base.r, max(base.g, base.b)), 1e-4);
    // Coloured or metallic film is aluminised. Pale film with neither is woven cloth.
    float film = clamp(max(smoothstep(0.25, 0.45, saturation), smoothstep(0.25, 0.5, metal)), 0.0, 1.0);
    // Amber film over aluminium is orange-gold, never green.
    base.g = min(base.g, mix(base.g, base.r * 0.73, step(base.b, base.g * 0.6) * step(base.g, base.r * 1.1)));
    base.b = max(base.b, base.g * 0.24);
    s.slope *= mix(0.4, 1.0, film);
    s.metal = mix(0.0, 0.93, film);
    s.rough = mix(0.72, 0.24 + rs.x * 0.5 + rs2.x * 0.15, film);
    s.base = mix(base, min(base * 1.55 + 0.05, vec3(0.95)), film) * mix(1.0, 0.76 + 0.48 * rs.y, mix(0.15, 1.0, film)) * (0.93 + 0.14 * hash12(floor(cell)));
    s.base = mix(s.base, s.base * 1.12, seam);
  } else if (kind == ${SurfaceClass.CELL}) {
    float pitch = clamp(size * 0.12, 0.02, 0.08);
    vec2 at = uSurface.z > 0.5 ? vTextureCoord * uSurface.z : q / vec2(pitch, pitch * 0.55);
    vec2 pxAt = uSurface.z > 0.5 ? duv * uSurface.z : vec2(px) / vec2(pitch, pitch * 0.55);
    vec2 id = floor(at);
    vec2 e = 0.5 - abs(fract(at) - 0.5);
    float edgePx = max(pxAt.x, pxAt.y);
    float far = smoothstep(0.35, 1.2, edgePx);
    // Cell outline with cropped corners, and the gap around it.
    float edge = min(min(e.x, e.y) - 0.022, (e.x + e.y) * 0.707 - 0.1);
    float inside = mix(smoothstep(-0.5 * edgePx, 0.5 * edgePx + 1e-4, edge), 0.93, far);
    float bus = max(lines(at.x + 0.25, 0.5, 0.018, pxAt.x), 0.45 * lines(at.y, 0.06, 0.006, pxAt.y));
    float pick = hash12(id + 3.0);
    vec3 silicon = mix(vec3(0.010, 0.016, 0.052), vec3(0.020, 0.024, 0.060), pick) * mix(vec3(1.0), base * 1.6, 0.35);
    // An untextured cell material in a strong color states its own: copper flexible blankets, blue or teal cells.
    float strong = 1.0 - min(base.r, min(base.g, base.b)) / max(max(base.r, max(base.g, base.b)), 1e-4);
    float stated = smoothstep(0.76, 0.86, strong) * step(uPbrMaps.x, 0.5);
    silicon = mix(silicon, base * (0.75 + 0.5 * pick), stated);
    s.base = mix(vec3(0.16, 0.13, 0.09), mix(silicon, vec3(0.34, 0.34, 0.36), bus), inside);
    s.metal = 0.25 * bus * inside;
    // Cover glass with a blue-violet anti-reflection coat. Each cell sits at its own slight angle.
    s.f0 = mix(vec3(0.04), mix(vec3(0.034, 0.042, 0.085), vec3(0.045), stated * step(base.b, base.r)), inside);
    s.rough = mix(0.5, 0.085 + 0.05 * far, inside);
    vec2 tilt = (vec2(pick, hash12(id + 17.0)) - 0.5) * 0.035 * (1.0 - far);
    s.slope = qx * tilt.x + qy * tilt.y;
    // A detailed cell picture made for this craft (the ISS wings) keeps its own colours and only gains the glass.
    float authored = step(0.5, uPbrMaps.x) * step(uPbrMaps.x, 1.5);
    s.base = mix(s.base, base, authored);
    s.metal = mix(s.metal, metal, authored);
    s.rough = mix(s.rough, 0.16, authored);
  } else if (kind == ${SurfaceClass.RADIATOR}) {
    float tile = clamp(size * 0.13, 0.02, 0.08);
    vec2 id = floor(q / tile + 0.5);
    float gap = max(lines(q.x, tile, tile * 0.05, px), lines(q.y, tile, tile * 0.05, px));
    float fade = 1.0 - smoothstep(0.35, 1.1, px / tile);
    vec2 tilt = (vec2(hash12(id), hash12(id + 9.0)) - 0.5) * 0.03 * fade;
    s.slope = projected(${f(SurfaceLayer.PAINT)}, p / 0.9, w, rs) * 0.08 + qx * tilt.x + qy * tilt.y;
    float joint = max(lines(q.x, tile * 12.0, tile * 0.16, px), lines(q.y, tile * 9.0, tile * 0.16, px));
    s.base = min(base * 1.2, vec3(0.86)) * (0.9 + 0.2 * rs.y) * (1.0 - 0.06 * fade * hash12(id + 5.0));
    s.base *= 1.0 - 0.45 * gap - 0.4 * joint;
    // Silvered quartz: partly a mirror, partly bright and diffuse.
    s.metal = 0.42;
    s.rough = 0.16 + rs.x * 0.3 + 0.1 * (1.0 - fade);
  } else if (kind == ${SurfaceClass.METAL}) {
    s.slope = projected(${f(SurfaceLayer.BRUSHED)}, p / clamp(size * 0.8, 0.1, 0.6), w, rs) * 0.09;
    s.metal = max(metal, 0.72);
    s.rough = clamp(rough * 0.62 + rs.x * 0.55, 0.12, 0.8);
    s.base = min(base * 1.45, vec3(0.92)) * (0.6 + 0.8 * rs.y);
    // Metal authored as near-mirror smooth was polished by hand: no brush marks.
    float polished = 1.0 - smoothstep(0.07, 0.1, rough);
    s.slope *= 1.0 - polished;
    s.rough = mix(s.rough, 0.06, polished);
    s.metal = mix(s.metal, 1.0, polished);
    s.base = mix(s.base, min(base * 1.45, vec3(0.92)), polished);
  } else if (kind == ${SurfaceClass.DARK}) {
    s.slope = projected(${f(SurfaceLayer.PAINT)}, p / clamp(size * 0.6, 0.1, 0.5), w, rs) * 0.1;
    float joint = max(lines(q.x, size * 2.1, size * 0.012, px), lines(q.y, size * 1.6, size * 0.012, px));
    s.metal = metal * 0.45;
    s.rough = clamp(0.36 + rs.x * 0.8, 0.2, 0.9);
    s.base = base * (0.6 + 0.8 * rs.y) * (1.0 - 0.5 * joint);
  } else if (kind == ${SurfaceClass.COMPOSITE}) {
    float weave = 1.0 - smoothstep(0.12, 0.34, luminance);
    vec3 cloth = projected(${f(SurfaceLayer.WEAVE)}, p / clamp(size * 0.35, 0.08, 0.32), w, rs);
    vec3 coat = projected(${f(SurfaceLayer.PAINT)}, p / clamp(size * 1.2, 0.2, 1.2), w, rs2);
    s.slope = mix(coat * 0.12, cloth * 0.13, weave);
    s.metal = metal * 0.25;
    s.rough = clamp(mix(0.5 + rs2.x * 0.5, 0.26 + rs.x, weave), 0.2, 0.9);
    s.base = base * mix(0.75 + 0.5 * rs2.y, 2.0 * rs.y, weave);
  } else if (kind == ${SurfaceClass.HULL}) {
    s.slope = projected(${f(SurfaceLayer.STREAK)}, p / vec3(2.4, 7.0, 2.4), w, rs) * 0.1;
    // Stages are built along Y: ring welds, and joints that run the length of the stage.
    float around = atan(p.x, p.z) * 0.15915494;
    float reach = max(length(p.xz), 0.05);
    float ring = lines(p.y, size * 2.2, 0.02, max(dp.y, 1e-6));
    float joint = lines(around * 6.2831853 * reach, 6.2831853 * reach / 6.0, 0.014, max(length(dp.xz), 1e-6));
    float side = 1.0 - w.y;
    float seam = max(ring, joint) * side;
    float bay = hash12(vec2(floor(p.y / (size * 2.2) + 0.5), floor(around * 6.0 + 0.5)));
    s.metal = metal * 0.4;
    s.rough = clamp(0.42 + rs.x * 0.7, 0.3, 0.9);
    s.base = base * (0.5 + rs.y) * (0.94 + 0.09 * bay * side) * (1.0 - 0.42 * seam);
  } else if (kind == ${SurfaceClass.NOZZLE}) {
    s.slope = projected(${f(SurfaceLayer.BRUSHED)}, p.yxz / clamp(size, 0.2, 0.8), w, rs) * 0.12;
    projected(${f(SurfaceLayer.CLOUD)}, p / clamp(size * 4.0, 0.6, 4.0), w, rs2);
    // Oxide colours left by heat: straw, then violet, then blue.
    float heat = smoothstep(0.25, 0.75, rs2.y + 0.12 * sin(p.y * 9.0 / max(size, 0.2)));
    vec3 oxide = mix(mix(vec3(1.25, 1.0, 0.72), vec3(1.0, 0.8, 0.95), smoothstep(0.25, 0.6, heat)), vec3(0.72, 0.86, 1.22), smoothstep(0.6, 1.0, heat));
    s.metal = 0.85;
    s.rough = clamp(0.3 + rs.x * 0.6, 0.2, 0.8);
    s.base = min((base * 1.5 + 0.06) * oxide, vec3(0.8)) * (0.6 + 0.8 * rs.y);
  } else if (kind == ${SurfaceClass.OPTIC}) {
    s.metal = 0.0;
    s.rough = 0.05;
    s.base = base * 0.35;
    s.f0 = vec3(0.075, 0.05, 0.095);
  } else if (kind == ${SurfaceClass.MESH}) {
    s.slope = projected(${f(SurfaceLayer.WEAVE)}, p / 0.12, w, rs) * 0.3;
    s.slope += projected(${f(SurfaceLayer.FOIL)}, p / (size * 3.0), w, rs2) * 0.05;
    s.metal = 0.9;
    s.rough = clamp(0.38 + rs.x * 0.4, 0.3, 0.8);
    s.base = min(base * 1.35, vec3(0.9)) * (0.5 + rs.y);
  } else {
    // Painted panels, and anything not recognised.
    float paint = kind == ${SurfaceClass.PAINT} ? 1.0 : 0.0;
    s.slope = projected(${f(SurfaceLayer.PAINT)}, p / clamp(size * 1.6, 0.2, 1.5), w, rs) * 0.1;
    vec2 panel = vec2(size * 2.3, size * 1.7);
    float jointWidth = clamp(size * 0.014, 0.0012, 0.008);
    vec2 toJoint = abs(fract(q / panel + 0.5) - 0.5) * panel;
    float joint = max(lines(q.x, panel.x, jointWidth, px), lines(q.y, panel.y, jointWidth, px)) * paint;
    // Fasteners in a row on each side of a joint.
    float pitch = clamp(size * 0.3, 0.02, 0.2);
    float head = pitch * 0.075;
    vec2 along = abs(fract(q / pitch) - 0.5) * pitch;
    float inset = pitch * 0.2;
    float dist = min(length(vec2(toJoint.x - inset, along.y)), length(vec2(toJoint.y - inset, along.x)));
    float bolt = (1.0 - smoothstep(head - px, head + px, dist)) * min(1.0, head / px) * (1.0 - smoothstep(0.1, 0.3, px / pitch)) * paint;
    s.metal = mix(metal * 0.6, 0.7, bolt * 0.5);
    s.rough = clamp(mix(rough * 0.62 + rs.x * 0.7, 0.35, bolt), 0.22, 0.95);
    float sheet = hash12(floor(q / panel + 0.5));
    s.base = base * (0.68 + 0.64 * rs.y) * mix(1.0, 0.94 + 0.1 * sheet, paint) * (1.0 - 0.45 * joint) * (1.0 - 0.12 * bolt);
  }
  return s;
}
`;
