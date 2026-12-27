import { cos, dot, Fn, float, max, mix, mod, pow, select, sin, vec2, vec3, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';

/** What the surface of a star shows in one frame */
export interface SunDiscNodes {
  /** Picture of the surface at this place */
  picture: THREE.Node<'vec3'>;
  uv: THREE.Node<'vec2'>;
  /** Interpolated, not normalized */
  normal: THREE.Node<'vec3'>;
  lightDirection: THREE.Node<'vec3'>;
  /** Share of the picture in the plain color */
  textureBlend: THREE.Node<'float'>;
  /** Moves the flames */
  time: THREE.Node<'float'>;
  /** Above 0.5: show the picture with flames. Otherwise a plain warm ball. */
  isTexture: THREE.Node<'float'>;
}

/** Waves over the surface that repeat without a seam */
const flames = (uv: THREE.Node<'vec2'>, t: THREE.Node<'float'>): THREE.Node<'float'> => {
  const at = vec2(mod(uv.x, 1), mod(uv.y, 1));
  const turn = Math.PI * 2;

  return sin(at.x.mul(turn).add(t.mul(4)))
    .mul(cos(at.y.mul(turn).sub(t.mul(3))))
    .add(sin(at.x.mul(turn * 2).sub(t.mul(2.4))).mul(0.7))
    .add(cos(at.y.mul(turn * 2).add(t.mul(3.4))).mul(0.7))
    .add(
      sin(
        at.x
          .add(at.y)
          .mul(turn * 4)
          .add(t.mul(6))
      ).mul(0.3)
    )
    .mul(0.5) as unknown as THREE.Node<'float'>;
};

export const sunDiscColor = ({ picture, uv, normal, lightDirection, textureBlend, time, isTexture }: SunDiscNodes): THREE.Node<'vec4'> =>
  Fn(() => {
    const fire = flames(uv, time).toVar();
    const base = picture.toVar();
    const fireColor = vec3(1, 0.7, 0.2).mul(fire.mul(0.7).add(1));
    const textured = mix(base, fireColor, fire.mul(0.3).add(0.7));
    const a = pow(max(dot(normal, lightDirection.negate()), 0.1), float(0.005));
    const plain = vec3(a.add(fire.mul(0.5)), a.mul(0.85).add(fire.mul(0.3)), a.mul(0.7).add(fire.mul(0.2)));

    return vec4(select(isTexture.greaterThan(0.5), textured, mix(plain, base, textureBlend)), 1);
  })() as unknown as THREE.Node<'vec4'>;
