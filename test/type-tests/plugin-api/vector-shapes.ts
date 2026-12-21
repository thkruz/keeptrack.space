/**
 * Compile-time contract of the vector and matrix shapes the public API names (Plugin API 2.0). Checked by
 * `npm run typecheck`; never executed. The declarations own these shapes; a `gl-matrix` value is still accepted where an
 * author passes one, and results can be passed on to `gl-matrix` functions.
 */
import { getCamera, keepTrackApi, setCovarianceBubbleRadii } from '@keeptrack/plugin-api';
import { type CameraModeDefinition, type CameraModeFrame, CameraType } from '@keeptrack/plugin-api';
import { mat4, vec3 } from 'gl-matrix';

const radii: vec3 = vec3.fromValues(1, 2, 3);

setCovarianceBubbleRadii('primary', radii);
setCovarianceBubbleRadii('primary', [1, 2, 3]);
setCovarianceBubbleRadii('primary', new Float32Array(3));

const camera = getCamera();
const origin: vec3 = vec3.create();

// A gl-matrix vec3 is accepted as the origin, and the result is accepted by gl-matrix functions.
export const eye = vec3.add(vec3.create(), camera.getCamPos(origin), camera.getCamPosEarthCentered());
export const copy = mat4.clone(camera.projectionMatrix);
export const same = mat4.clone(keepTrackApi.getMainCamera().matrixWorldInverse);

// A projected camera mode writes into the frame matrix with gl-matrix in place.
export const definition: CameraModeDefinition = {
  name: 'vector-shapes',
  cameraType: CameraType.FLAT_MAP,
  createHandler: () => ({
    onFrame: (frame: CameraModeFrame) => {
      mat4.ortho(frame.projectionMatrix, -1, 1, -1, 1, 0.1, 10);
    },
  }),
};
