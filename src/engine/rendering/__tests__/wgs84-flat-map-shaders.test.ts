import { RADIUS_OF_EARTH } from '@app/engine/utils/constants';
import { writeFlatMapVertices } from '../draw-manager/flat-map-vertices';
import { geodeticLatitudeGlslMirror } from '../shaders/wgs84-glsl';

it('maps a high-latitude label to geodetic latitude in the flat view', () => {
  const point = new Float32Array([3200, 0, 5500]);
  const mapped = writeFlatMapVertices(point, 0, 0, new Float32Array(3));
  const latitude = geodeticLatitudeGlslMirror(point[0], point[1], point[2]);

  expect(mapped[1]).toBeCloseTo(latitude * RADIUS_OF_EARTH, 2);
  expect(Math.abs(mapped[1] - Math.atan2(5500, 3200) * RADIUS_OF_EARTH)).toBeGreaterThan(1);
});
