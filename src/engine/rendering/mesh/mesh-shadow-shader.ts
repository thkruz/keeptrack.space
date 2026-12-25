/**
 * Shader code for the shadows a satellite model casts on itself.
 *
 * Two depth pictures of the model feed it (see mesh-shadow.ts): one from the Sun, and an atlas from many directions all
 * around. Everything works in model space divided by the model's radius, so 1.0 is one radius for every model.
 */

/** Directions in the ambient atlas, spread evenly over the sphere. Must fit AMBIENT_GRID. */
export const AMBIENT_DIRECTIONS = 32;
/** Atlas layout: columns, rows. */
export const AMBIENT_GRID: readonly [number, number] = [8, 4];

export type Axes = { x: readonly number[]; y: readonly number[]; z: readonly number[] };

/** Right-handed axes around a unit direction (Duff et al. 2017, "Building an Orthonormal Basis, Revisited"). */
export const axesAround = (d: ArrayLike<number>): Axes => {
  const sign = d[2] >= 0 ? 1 : -1;
  const a = -1 / (sign + d[2]);
  const b = d[0] * d[1] * a;

  return { x: [1 + sign * d[0] * d[0] * a, sign * b, -sign * d[0]], y: [b, sign + d[1] * d[1] * a, -d[1]], z: [d[0], d[1], d[2]] };
};

/** Direction `i` of the ambient atlas: a Fibonacci spiral over the sphere. Points from the model outward. */
export const ambientDirection = (i: number): [number, number, number] => {
  const z = 1 - (2 * i + 1) / AMBIENT_DIRECTIONS;
  const r = Math.sqrt(1 - z * z);
  const phi = i * Math.PI * (3 - Math.sqrt(5));

  return [r * Math.cos(phi), r * Math.sin(phi), z];
};

const vec = (v: readonly number[]): string => `vec3(${v.map((n) => n.toFixed(6)).join(', ')})`;

const ambientCalls = Array.from({ length: AMBIENT_DIRECTIONS }, (_, i) => {
  const { x, y, z } = axesAround(ambientDirection(i));

  return `ambientTap(p, n, e, ${vec(x)}, ${vec(y)}, ${vec(z)}, vec2(${(i % AMBIENT_GRID[0]).toFixed(1)}, ${Math.floor(i / AMBIENT_GRID[0]).toFixed(1)}), sky, earth, bounce);`;
}).join('\n  ');

export const MESH_DEPTH_VERT = `#version 300 es
precision highp float;
in vec3 aVertexPosition;
uniform vec3 uCenter;
uniform vec3 uAxisX;
uniform vec3 uAxisY;
uniform vec3 uAxisZ;
void main(void) {
  vec3 p = aVertexPosition - uCenter;
  // Nearer to the light is a smaller depth.
  gl_Position = vec4(dot(p, uAxisX), dot(p, uAxisY), -dot(p, uAxisZ), 1.0);
}
`;

export const MESH_DEPTH_FRAG = `#version 300 es
precision highp float;
void main(void) {}
`;

/**
 * Needs the varyings vModelPos and vModelNormal (model space) and vPosition (view space). Call meshShadow() once at the top
 * of main(): it takes derivatives. Results: `sunVisible`, `skyVisible` and `earthVisible`, each 0 (blocked) to 1 (open), and
 * `sunBounce`, the sunlight that reaches the surface off other parts of the model as a share of direct sunlight.
 */
export const MESH_SHADOW_SHADER = `
uniform float uShadowOn;
uniform float uAmbientOn;
uniform highp sampler2D uShadowMap;
uniform highp sampler2D uAmbientMap;
uniform vec3 uShadowCenter;
uniform float uShadowScale;
uniform vec3 uShadowX;
uniform vec3 uShadowY;
uniform vec3 uShadowZ;
uniform vec3 uShadowEarth;
uniform vec2 uShadowSize;

// Half the Sun's 0.53 degree disk as a slope: a shadow edge blurs by this much per unit of distance to what casts it.
const float SUN_SLOPE = 0.00465;

float sunVisible = 1.0;
float skyVisible = 1.0;
float earthVisible = 1.0;
float sunBounce = 0.0;

// How much sunlight an average spacecraft part passes on: about 0.4 reflected, and about half of it in shadow itself.
const float BOUNCE_ALBEDO = 0.2;

float shadowDepth(ivec2 texel) {
  return texelFetch(uShadowMap, clamp(texel, ivec2(0), ivec2(int(uShadowSize.x) - 1)), 0).r;
}

// One lookup with the four nearest texels compared first and blended after.
float shadowTap(vec2 uv, float depth) {
  vec2 t = uv * uShadowSize.x - 0.5;
  ivec2 i = ivec2(floor(t));
  vec2 f = fract(t);
  float a = step(depth, shadowDepth(i));
  float b = step(depth, shadowDepth(i + ivec2(1, 0)));
  float c = step(depth, shadowDepth(i + ivec2(0, 1)));
  float d = step(depth, shadowDepth(i + ivec2(1, 1)));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec2 diskPoint(int i, float count) {
  float r = sqrt((float(i) + 0.5) / count);
  float t = float(i) * 2.39996323;
  return r * vec2(cos(t), sin(t));
}

// g: true surface normal turned toward the Sun side it faces.
float sunShadow(vec3 p, vec3 g) {
  float texel = 2.0 / uShadowSize.x;
  float facing = dot(g, uShadowZ);
  // Step off the surface so it does not shadow itself; more where the light grazes it.
  vec3 q = p + g * sign(facing) * texel * (0.6 + 1.6 * (1.0 - abs(facing)));
  vec2 uv = 0.5 + 0.5 * vec2(dot(q, uShadowX), dot(q, uShadowY));
  float depth = 0.5 - 0.5 * dot(q, uShadowZ) - 0.35 * texel;

  // How far away is whatever blocks the Sun here?
  float reach = max(SUN_SLOPE * depth, 1.5 / uShadowSize.x);
  float blocker = 0.0;
  float blockers = 0.0;
  for (int i = 0; i < 12; i++) {
    float z = shadowDepth(ivec2((uv + reach * diskPoint(i, 12.0)) * uShadowSize.x));
    if (z < depth) { blocker += z; blockers += 1.0; }
  }
  if (blockers < 0.5) { return 1.0; }
  // uv and depth both run 0..1 over two radii, so the slope applies to them directly.
  float blur = max(SUN_SLOPE * (depth - blocker / blockers), 1.1 / uShadowSize.x);
  float lit = 0.0;
  for (int i = 0; i < 16; i++) {
    lit += shadowTap(uv + blur * diskPoint(i, 16.0), depth);
  }
  return lit / 16.0;
}

float ambientDepth(ivec2 texel, ivec2 origin) {
  return texelFetch(uAmbientMap, origin + clamp(texel, ivec2(0), ivec2(int(uShadowSize.y) - 1)), 0).r;
}

void ambientTap(vec3 p, vec3 n, vec3 e, vec3 x, vec3 y, vec3 z, vec2 tile, inout vec2 sky, inout vec2 earth, inout float bounce) {
  float weight = dot(n, z);
  if (weight <= 0.0) { return; }
  vec2 t = (0.5 + 0.5 * vec2(dot(p, x), dot(p, y))) * uShadowSize.y - 0.5;
  float depth = 0.5 - 0.5 * dot(p, z);
  ivec2 origin = ivec2(tile * uShadowSize.y);
  ivec2 i = ivec2(floor(t));
  vec2 f = fract(t);
  float a = step(depth, ambientDepth(i, origin));
  float b = step(depth, ambientDepth(i + ivec2(1, 0), origin));
  float c = step(depth, ambientDepth(i + ivec2(0, 1), origin));
  float d = step(depth, ambientDepth(i + ivec2(1, 1), origin));
  float open = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  float toEarth = 0.5 + 0.5 * dot(z, e);
  sky += vec2(open, 1.0) * weight;
  // A part that blocks this direction shows its near side, which is sunlit when it lies away from the Sun.
  bounce += (1.0 - open) * weight * max(-dot(z, uShadowZ), 0.0);
  earth += vec2(open, 1.0) * weight * toEarth * toEarth;
}

void ambientShadow(vec3 surface, vec3 n) {
  // Step off the surface by about one and a half texels of the coarse atlas.
  vec3 p = surface + n * (3.2 / uShadowSize.y);
  vec3 e = uShadowEarth;
  vec2 sky = vec2(0.0);
  vec2 earth = vec2(0.0);
  float bounce = 0.0;
  ${ambientCalls}
  skyVisible = sky.y > 0.0 ? sky.x / sky.y : 1.0;
  earthVisible = earth.y > 0.0 ? earth.x / earth.y : 1.0;
  sunBounce = sky.y > 0.0 ? BOUNCE_ALBEDO * bounce / sky.y : 0.0;
}

void meshShadow(void) {
  vec3 p = (vModelPos - uShadowCenter) * uShadowScale;
  vec3 g = cross(dFdx(p), dFdy(p));
  vec3 view = cross(dFdx(vPosition.xyz), dFdy(vPosition.xyz));
  // Model and view space differ by a rotation, so the side facing the camera is the same in both.
  float side = dot(view, vPosition.xyz) > 0.0 ? -1.0 : 1.0;
  float len = length(g);
  if (len <= 0.0) { return; }
  g *= side / len;
  if (uShadowOn > 0.5) { sunVisible = sunShadow(p, g); }
  if (uAmbientOn > 0.5) {
    vec3 n = vModelNormal;
    float nLen = length(n);
    n = nLen > 0.0 ? n / nLen : g;
    // Some models carry normals that point inward.
    ambientShadow(p, dot(n, g) < 0.0 ? -n : n);
  }
}
`;
