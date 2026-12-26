import { EARTHSHINE_ARTISTIC_GAIN } from './earthshine';
import { SURFACE_SHADER } from './surface-shader';
import { SurfaceLayer } from './surface-textures';

/**
 * Opaque glTF metallic/roughness shading, in view space. Parts reflect an analytical Earth against black space. Reads
 * `sunVisible`, `skyVisible`, `earthVisible` and `sunBounce` from mesh-shadow-shader.ts, which must come first.
 */
export const PBR_SHADER = `
uniform bool uPbrEnabled;
uniform float uSceneReferred;
uniform mat3 uPbrViewRotation;
uniform vec4 uPbrFactors;
uniform vec4 uPbrMaps;
uniform bool uPbrDoubleSided;
uniform sampler2D uPbrBase;
uniform sampler2D uPbrMR;
uniform sampler2D uPbrNormal;
uniform sampler2D uPbrAO;
/** Sine of the Earth's angular radius seen from the satellite; 0 when there is no Earth to reflect. */
uniform float uEarthDisk;
uniform float uEarthGain;
const float PI = 3.14159265359;
const float SUN_IRRADIANCE = 3.5;
const float ECLIPSE_FILL = 0.07;
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 linearToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 fresnel(float cosTheta, vec3 f0) {
  return f0 + (1.0 - f0) * pow(1.0 - clamp(cosTheta, 0.0, 1.0), 5.0);
}
${SURFACE_SHADER}
vec3 pbrNormal(vec3 slope) {
  vec3 m = normalize(vModelNormal);
  vec3 bent = normalize(m + slope - m * dot(m, slope));
  vec3 n = normalize(uPbrViewRotation * uNormalMatrix * bent);
  if (uPbrDoubleSided && !gl_FrontFacing) n = -n;
  if (uPbrMaps.z > 0.5) {
    vec3 dp1 = dFdx(vPosition.xyz), dp2 = dFdy(vPosition.xyz);
    vec2 duv1 = dFdx(vTextureCoord), duv2 = dFdy(vTextureCoord);
    vec3 dp2perp = cross(dp2, n), dp1perp = cross(n, dp1);
    vec3 t = dp2perp * duv1.x + dp1perp * duv2.x;
    vec3 b = dp2perp * duv1.y + dp1perp * duv2.y;
    float length2 = max(dot(t,t), dot(b,b));
    if (length2 > 1e-20) {
      vec3 sampled = texture(uPbrNormal, vTextureCoord).xyz * 2.0 - 1.0;
      sampled.xy *= uPbrFactors.z;
      float inv = inversesqrt(length2);
      n = normalize(mat3(t * inv, b * inv, n) * sampled);
    }
  }
  return n;
}
// Materials with their own roughness or normal maps are already detailed.
bool hasProceduralSurface() {
  return uSurface.w > 0.5 && uPbrMaps.y < 0.5 && uPbrMaps.z < 0.5;
}
/** Radiance arriving from direction r (view space): the lit, clouded Earth, its thin blue limb, or nothing. */
vec3 surroundings(vec3 r, vec3 earthDir, vec3 l, float rough) {
  float sinA = min(uEarthDisk, 0.9999);
  float cosA = sqrt(1.0 - sinA * sinA);
  float b = dot(r, earthDir);
  // About the width of the GGX lobe. Any less and crumpled film turns into hard-edged patches.
  float blur = 0.004 + 1.1 * rough * smoothstep(0.08, 0.3, rough) + 0.25 * rough * rough;
  float disk = smoothstep(cosA - blur, cosA + blur, b);
  // Where the ray meets an Earth of radius sinA at distance 1. A grazing ray uses the limb.
  float c = max(b, cosA);
  float t = c - sqrt(max(sinA * sinA - (1.0 - c * c), 0.0));
  vec3 up = (r * t - earthDir) / max(sinA, 1e-4);
  up /= max(length(up), 1e-4);
  float day = smoothstep(-0.08, 0.25, dot(up, l)) * (0.25 + 0.75 * max(dot(up, l), 0.0));
  vec3 fixedUp = transpose(uPbrViewRotation) * up;
  float level = 1.0 + 7.0 * rough;
  float cloud = textureLod(uSurfaceDetail, vec3(fixedUp.xy * 1.7 + fixedUp.z * 0.6, ${SurfaceLayer.CLOUD.toFixed(1)}), level).a;
  cloud = mix(0.35, smoothstep(0.42, 0.68, cloud), uSurface.w);
  vec3 ground = mix(vec3(0.03, 0.075, 0.17), vec3(0.72, 0.75, 0.78), cloud);
  float limb = 1.0 - smoothstep(0.0, 0.35, dot(up, -r));
  ground = mix(ground, vec3(0.30, 0.48, 0.85), 0.6 * limb);
  return ground * day * disk * step(1e-4, uEarthDisk) * SUN_IRRADIANCE / PI;
}
/** Split-sum environment reflectance (Karis approximation). */
vec3 environmentBrdf(vec3 f0, float rough, float nv) {
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}
vec3 shadePbr(vec3 base) {
  vec3 mr = uPbrMaps.y > 0.5 ? texture(uPbrMR, vTextureCoord).rgb : vec3(1.0);
  float ao = uPbrMaps.w > 0.5 ? mix(1.0, texture(uPbrAO, vTextureCoord).r, uPbrFactors.w) : 1.0;
  Surface s = Surface(base, vec3(0.04), clamp(uPbrFactors.x * mr.b, 0.0, 1.0), clamp(uPbrFactors.y * mr.g, 0.045, 1.0), vec3(0.0));
  if (hasProceduralSurface()) {
    s = applySurface(base, s.metal, s.rough);
  }
  base = s.base;
  float metal = s.metal;
  vec3 n = pbrNormal(s.slope), v = normalize(-vPosition.xyz);
  // Detail smaller than a pixel must widen the highlight, or it sparkles.
  vec3 dnx = dFdx(n), dny = dFdy(n);
  float spread = min(0.18, 0.25 * (dot(dnx, dnx) + dot(dny, dny)));
  float rough = clamp(sqrt(sqrt(pow(s.rough, 4.0) + spread)), 0.045, 1.0);
  vec3 l = normalize(uPbrViewRotation * vLightDirection);
  vec3 h = normalize(v + l);
  float nv = max(abs(dot(n,v)), 0.001), nl = max(dot(n,l), 0.0);
  float nh = max(dot(n,h), 0.0), vh = max(dot(v,h), 0.0);
  float alpha = rough * rough, a2 = alpha * alpha;
  float d = a2 / max(PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0), 1e-7);
  float gv = 2.0 * nv / (nv + sqrt(a2 + (1.0 - a2) * nv * nv));
  float gl = 2.0 * nl / max(nl + sqrt(a2 + (1.0 - a2) * nl * nl), 1e-5);
  vec3 f0 = mix(s.f0, base, metal);
  vec3 f = fresnel(vh, f0);
  vec3 brdf = (1.0 - f) * (1.0 - metal) * base / PI + d * gv * gl * f / max(4.0 * nv * nl, 0.001);
  float inSun = clamp(vInSun, 0.0, 1.0);
  // The flat face decides what the Sun can reach; creases only tilt the light on it.
  vec3 faceNormal = normalize(uPbrViewRotation * vTransformedNormal);
  if (dot(n, faceNormal) < 0.0) faceNormal = -faceNormal;
  float facing = smoothstep(-0.02, 0.06, dot(faceNormal, l));
  vec3 color = brdf * nl * facing * inSun * sunVisible * SUN_IRRADIANCE;
  // Sunlight off nearby parts. Metals reflect it too, so the whole base color counts.
  color += ao * base / PI * sunBounce * inSun * SUN_IRRADIANCE;
  vec3 earthDir = uPbrViewRotation * uEarthshineDir;
  float earthLength = length(earthDir);
  earthDir /= max(earthLength, 0.0001);
  vec3 r = reflect(-v, n);
  float earthDiffuse = max(0.0, 0.5 + 0.5 * dot(n, earthDir));
  // Undo the legacy shader's artistic gain; use the same irradiance scale as the Sun.
  // E / PI approximates the mean radiance of a diffuse hemispherical environment.
  vec3 earthLight = uEarthshine * (SUN_IRRADIANCE / (${EARTHSHINE_ARTISTIC_GAIN.toFixed(1)} * PI));
  vec3 reflectance = environmentBrdf(f0, rough, nv);
  // Without a known Earth size (presentation light), fall back to a broad lobe around the light direction.
  vec3 lobe = earthLight * smoothstep(-0.3 - rough * 0.3, 0.6, dot(r, earthDir)) * (1.0 - 0.55 * rough);
  vec3 reflected = uEarthDisk > 0.0 ? surroundings(r, earthDir, l, rough) * uEarthGain : lobe;
  color += ao * earthVisible * (earthLight * (1.0 - metal) * base * earthDiffuse + reflected * reflectance);
  // Small readability floor, separate from the directional Sun term. Metals get some too: space is black, a hidden part is not useful.
  color += ao * skyVisible * base * mix(0.025, 0.035 + 0.05 * (0.5 + 0.5 * dot(n, v)) * (1.0 - rough), metal);
  // In eclipse, a stronger fill keeps the model readable, as the OBJ shader does. It includes metals, which have
  // nothing else to reflect there, and leans slightly toward the Sun side so the shape still shows.
  color += ao * skyVisible * base * ECLIPSE_FILL * (0.75 + 0.25 * nl) * (1.0 - inSun);
  // Filmic highlight compression, then output encoding. All lighting above is linear.
  float peak = max(color.r, max(color.g, color.b));
  color = clamp((color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0);
  // The HDR scenery keeps what the curve cut off, so a glint can bloom.
  color *= 1.0 + uSceneReferred * min(max(peak - 2.5, 0.0) * 0.3, 5.0);
  return linearToSrgb(color);
}
`;
