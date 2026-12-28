import { ServiceLocator } from '@app/engine/core/service-locator';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import { geodeticLatitudeGlslMirror } from '../shaders/wgs84-glsl';

export const MAP_WIDTH = 2 * Math.PI * RADIUS_OF_EARTH;

const wrapNear = (x: number, center: number): number => {
  const d = x - center + MAP_WIDTH / 2;

  return center + (((d % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH) - MAP_WIDTH / 2;
};

/** Map x of an inertial position, on the copy of the map nearest to the camera. */
export const flatMapReferenceX = (x: number, y: number, gmst: number): number => wrapNear((Math.atan2(y, x) - gmst) * RADIUS_OF_EARTH, ServiceLocator.getMainCamera().flatMapPanX);

/** Moves inertial vertices onto the flat map, as the vertex shader of `ConeMesh` does. `referenceX` keeps a shape in one piece. */
export const writeFlatMapVertices = (vertices: Float32Array | Float64Array, gmst: number, referenceX: number, out: Float32Array): Float32Array => {
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i];
    const y = vertices[i + 1];
    const z = vertices[i + 2];

    out[i] = wrapNear((Math.atan2(y, x) - gmst) * RADIUS_OF_EARTH, referenceX);
    out[i + 1] = geodeticLatitudeGlslMirror(x, y, z) * RADIUS_OF_EARTH;
    out[i + 2] = (Math.hypot(x, y, z) - RADIUS_OF_EARTH) * 0.001;
  }

  return out;
};
