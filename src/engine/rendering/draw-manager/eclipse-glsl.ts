import { ECLIPSE_CRESCENT_DIMMING } from '@app/engine/rendering/three/fx/eclipse/eclipse-math';
import { glsl } from '@app/engine/utils/development/formatter';

/**
 * `eclipseSunlight(point, sun, moon)` = part of the Sun's light that is left at a place, 0 to 1. Same formula and same
 * inputs (km, one frame, radius in w) as `sunlightLeft` in three/fx/eclipse/eclipse-math.ts, for the shaders of the
 * backup engine. A Moon with radius 0 costs one test.
 */
export const ECLIPSE_GLSL = glsl`
    float eclipseLightLeftAt(float ratio, float apart) {
      float r2 = ratio * ratio;
      float area = max(1.0 - r2, 0.0);
      if (apart > abs(1.0 - ratio)) {
        float d2 = apart * apart;
        float sunAngle = acos(clamp((d2 + 1.0 - r2) / (2.0 * apart), -1.0, 1.0));
        float moonAngle = acos(clamp((d2 + r2 - 1.0) / (2.0 * apart * ratio), -1.0, 1.0));
        float kite = sqrt(max((1.0 + ratio - apart) * (apart + 1.0 - ratio) * (apart - 1.0 + ratio) * (apart + 1.0 + ratio), 0.0));
        area = clamp(1.0 - (sunAngle + r2 * moonAngle - 0.5 * kite) / 3.14159265, 0.0, 1.0);
      }
      return area + ${ECLIPSE_CRESCENT_DIMMING.toFixed(6)} * area * (1.0 - area) * (area - 0.5);
    }

    float eclipseSunlight(vec3 point, vec4 sun, vec4 moon) {
      if (moon.w <= 0.0) {
        return 1.0;
      }
      vec3 toSun = sun.xyz - point;
      vec3 toMoon = moon.xyz - point;
      float sunSize = sun.w / length(toSun);
      float ratio = moon.w / length(toMoon) / sunSize;
      float apart = length(normalize(toSun) - normalize(toMoon)) / sunSize;
      return apart >= 1.0 + ratio ? 1.0 : eclipseLightLeftAt(ratio, apart);
    }
`;
