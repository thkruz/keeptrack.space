import { settingsManager } from '../core/engine-settings';
import { errorManagerInstance } from '../utils/errorManager';
import { BufferAttribute } from './buffer-attribute';
import { BufferGeometry, GeometryParams } from './buffer-geometry';
import { buildIrregularSurface, IrregularBodyShape } from './irregular-body-shape';
import { type BodySurface, GlbWorkerClient } from './mesh/loaders/glb-worker-client';

interface IrregularBodyGeometryParams extends GeometryParams {
  shape: IrregularBodyShape;
  widthSegments: number;
  heightSegments: number;
}

/**
 * `SphereGeometry`'s drop-in twin for small irregular bodies: identical attribute layout,
 * winding and UV convention, but the vertex radii come from a procedural shape model
 * instead of a constant. See {@link IrregularBodyShape}.
 */
export class IrregularBodyGeometry extends BufferGeometry {
  readonly shape: IrregularBodyShape;
  readonly widthSegments: number;
  readonly heightSegments: number;
  /** Largest vertex radius, km. Used as the body's effective bounding radius. */
  readonly maxRadiusKm: number;

  private readonly vertices_: Float32Array;

  private static readonly builders_ = new WeakMap<WebGL2RenderingContext, GlbWorkerClient>();

  /** Share one idle-terminating mesh worker across the asteroids and irregular moons. */
  static async create(gl: WebGL2RenderingContext, params: IrregularBodyGeometryParams): Promise<IrregularBodyGeometry> {
    let prepared: BodySurface | undefined;

    if (typeof Worker === 'function' && !settingsManager.isDisablePropagationWorkers) {
      let builder = IrregularBodyGeometry.builders_.get(gl);

      if (!builder) {
        builder = new GlbWorkerClient(`${settingsManager.installDirectory}js/glbDecodeWorker.js?v=${__VERSION_DATE__}`);
        IrregularBodyGeometry.builders_.set(gl, builder);
      }
      try {
        prepared = await builder.buildBody(params.shape, params.widthSegments, params.heightSegments);
      } catch (error) {
        // Embeds may block workers. Generate the identical surface locally.
        errorManagerInstance.debug(error);
      }
    }

    return new IrregularBodyGeometry(gl, params, prepared);
  }

  constructor(gl: WebGL2RenderingContext, { shape, widthSegments, heightSegments, attributes = {}, cpuOnly }: IrregularBodyGeometryParams, prepared?: BodySurface) {
    super({
      cpuOnly,
      type: 'IrregularBodyGeometry',
      attributes: {
        ...{
          position: new BufferAttribute({
            location: 0,
            vertices: 3,
            stride: Float32Array.BYTES_PER_ELEMENT * 8,
            offset: 0,
          }),
          normal: new BufferAttribute({
            location: 1,
            vertices: 3,
            stride: Float32Array.BYTES_PER_ELEMENT * 8,
            offset: Float32Array.BYTES_PER_ELEMENT * 3,
          }),
          uv: new BufferAttribute({
            location: 2,
            vertices: 2,
            stride: Float32Array.BYTES_PER_ELEMENT * 8,
            offset: Float32Array.BYTES_PER_ELEMENT * 6,
          }),
          ...attributes,
        },
      },
    });

    this.gl = gl;
    this.shape = shape;
    this.widthSegments = widthSegments;
    this.heightSegments = heightSegments;

    const surface = prepared ?? buildIrregularSurface(shape, widthSegments, heightSegments);

    this.vertices_ = surface.positions;
    this.maxRadiusKm = surface.maxRadiusKm;

    this.setCombinedBuffer(gl, surface.combined);
    this.setIndex(gl, surface.indices);
  }

  /** Vertex positions, km, body-fixed. */
  getVertices(): Float32Array {
    return this.vertices_;
  }
}
