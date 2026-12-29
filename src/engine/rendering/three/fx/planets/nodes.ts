import { attribute, float, log, min, modelWorldMatrix, positionGeometry, varying, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { Float, Vec2, Vec3, Vec4 } from '../pass';

/**
 * A picture in the shader of a body. `texture(...)` and `uniformTexture(...)` of three.js fit, after a cast.
 * (0, 0) is the texel that the picture stores first.
 */
export interface PlanetPicture {
  sample(uv: Vec2): PlanetPicture & Vec4;
  bias(amount: number): PlanetPicture & Vec4;
  grad(dx: Vec2, dy: Vec2): PlanetPicture & Vec4;
  depth(layer: THREE.Node<'int'>): PlanetPicture & Vec4;
  load(texel: THREE.Node<'ivec2'>): PlanetPicture & Vec4;
  size(level: THREE.Node<'int'>): THREE.Node<'ivec2'>;
}

/** From the middle of the body to this point, in scene axes. Small numbers, however far the body is. */
export const fromBodyCenter = (): Vec3 => varying(modelWorldMatrix.mul(vec4(positionGeometry, 0)).xyz) as unknown as Vec3;
/** The `normal` of the shape in scene axes */
export const bodyNormal = (): Vec3 => varying(modelWorldMatrix.mul(vec4(attribute('normal', 'vec3'), 0)).xyz) as unknown as Vec3;
/** The `uv` of the shape */
export const bodyUv = (): Vec2 => varying(attribute('uv', 'vec2')) as unknown as Vec2;

/** The image stores opacity seen straight on; optical depth is what adds up along a slanted line. */
export const ringOpticalDepth = (opacity: Float): Float => log(float(1).sub(min(opacity, 0.97))).negate();
