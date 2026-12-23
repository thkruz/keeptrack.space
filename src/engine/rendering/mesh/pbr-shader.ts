import { EARTHSHINE_ARTISTIC_GAIN } from './earthshine';

/** Opaque glTF metallic/roughness shading, in view space. Earth reflection is analytical. */
export const PBR_SHADER = `
uniform bool uPbrEnabled;
uniform mat3 uPbrViewRotation;
uniform vec4 uPbrFactors;
uniform vec4 uPbrMaps;
uniform bool uPbrDoubleSided;
uniform sampler2D uPbrBase;
uniform sampler2D uPbrMR;
uniform sampler2D uPbrNormal;
uniform sampler2D uPbrAO;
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
vec3 pbrNormal() {
  vec3 n = normalize(uPbrViewRotation * vTransformedNormal);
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
vec3 shadePbr(vec3 base) {
  vec3 mr = uPbrMaps.y > 0.5 ? texture(uPbrMR, vTextureCoord).rgb : vec3(1.0);
  float metal = clamp(uPbrFactors.x * mr.b, 0.0, 1.0);
  float rough = clamp(uPbrFactors.y * mr.g, 0.045, 1.0);
  float ao = uPbrMaps.w > 0.5 ? mix(1.0, texture(uPbrAO, vTextureCoord).r, uPbrFactors.w) : 1.0;
  vec3 n = pbrNormal(), v = normalize(-vPosition.xyz);
  vec3 l = normalize(uPbrViewRotation * vLightDirection);
  vec3 h = normalize(v + l);
  float nv = max(dot(n,v), 0.001), nl = max(dot(n,l), 0.0);
  float nh = max(dot(n,h), 0.0), vh = max(dot(v,h), 0.0);
  float alpha = rough * rough, a2 = alpha * alpha;
  float d = a2 / max(PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0), 1e-7);
  float gv = 2.0 * nv / (nv + sqrt(a2 + (1.0 - a2) * nv * nv));
  float gl = 2.0 * nl / max(nl + sqrt(a2 + (1.0 - a2) * nl * nl), 1e-5);
  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 f = fresnel(vh, f0);
  vec3 brdf = (1.0 - f) * (1.0 - metal) * base / PI + d * gv * gl * f / max(4.0 * nv * nl, 0.001);
  vec3 color = brdf * nl * clamp(vInSun, 0.0, 1.0) * SUN_IRRADIANCE;
  // Low-cost Earth lobe: no scene cubemap or artificial studio lighting.
  vec3 earthDir = uPbrViewRotation * uEarthshineDir;
  float earthLength = length(earthDir);
  earthDir /= max(earthLength, 0.0001);
  vec3 r = reflect(-v, n);
  float earthReflection = smoothstep(-0.3 - rough * 0.3, 0.6, dot(r, earthDir));
  float earthDiffuse = max(0.0, 0.5 + 0.5 * dot(n, earthDir));
  // Undo the legacy shader's artistic gain; use the same irradiance scale as the Sun.
  // E / PI approximates the mean radiance of a diffuse hemispherical environment.
  vec3 earthLight = uEarthshine * (SUN_IRRADIANCE / (${EARTHSHINE_ARTISTIC_GAIN.toFixed(1)} * PI));
  color += ao * earthLight * ((1.0 - metal) * base * earthDiffuse + fresnel(nv, f0) * earthReflection * (1.0 - 0.55 * rough));
  // Small readability floor; kept separate from the directional Sun/eclipsing term.
  color += ao * base * (1.0 - metal) * 0.025;
  // In eclipse, a stronger fill keeps the model readable, as the OBJ shader does. It includes metals, which have
  // nothing else to reflect there, and leans slightly toward the Sun side so the shape still shows.
  color += ao * base * ECLIPSE_FILL * (0.75 + 0.25 * nl) * (1.0 - clamp(vInSun, 0.0, 1.0));
  // Filmic highlight compression, then output encoding. All lighting above is linear.
  color = clamp((color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0);
  return linearToSrgb(color);
}
`;
