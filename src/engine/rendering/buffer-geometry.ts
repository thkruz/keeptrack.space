import { mat4 } from 'gl-matrix';
import { v4 as uuidv4 } from 'uuid';
import { BufferAttribute } from './buffer-attribute';
import type { SceneryShape } from './three/scenery-types';

export interface GeometryParams {
  type?: string;
  attributes?: Record<string, BufferAttribute>;
}

export class BufferGeometry {
  id: number;
  /**
   * Unique number for this {@link BufferGeometry | BufferGeometry} instance.
   * @remarks Expects a `Integer`
   */
  /**
   * {@link http://en.wikipedia.org/wiki/Universally_unique_identifier | UUID} of this object instance.
   * @remarks This gets automatically assigned and shouldn't be edited.
   */
  uuid: string;
  /**
   * A Read-only _string_ to check if `this` object type.
   * @remarks Sub-classes will update this value.
   * @defaultValue `BufferGeometry`
   */
  readonly type: string;

  /**
   * The local model-view matrix for this object.
   */
  localMvMatrix = mat4.create();

  private shape_: Partial<SceneryShape> = {};

  /** Vertices and indices for three.js: replaced on each change. */
  get sceneryShape(): { vertices: Float32Array; indices: Uint16Array | Uint32Array } | null {
    return this.shape_.vertices && this.shape_.indices ? (this.shape_ as SceneryShape) : null;
  }

  private keep_(part: Partial<SceneryShape>): void {
    this.shape_ = { ...this.shape_, ...part };
  }

  static id = -1;
  attributes: Record<string, BufferAttribute>;

  /**
   * Create a new instance of {@link BufferGeometry}
   */
  constructor({ attributes, type = 'BufferGeometry' }: GeometryParams = {}) {
    this.id = BufferGeometry.id++;
    this.uuid = uuidv4();
    this.type = type;
    this.attributes = attributes ?? ({} as Record<string, BufferAttribute>);
    this.setAttributes(this.attributes);
  }

  setVertices(array: number[] | Float32Array) {
    const vertices = array instanceof Float32Array ? array : new Float32Array(array);

    this.keep_({ vertices });
    return vertices;
  }

  setIndices(array: number[] | Uint16Array | Uint32Array) {
    if (array instanceof Uint16Array || array instanceof Uint32Array) {
      this.keep_({ indices: array });
      return array;
    }

    // Use 32-bit indices when vertex count exceeds Uint16 range
    let maxVal = 0;

    for (let i = 0; i < array.length; i++) {
      if (array[i] > maxVal) {
        maxVal = array[i];
      }
    }

    const indices = maxVal > 65535 ? new Uint32Array(array) : new Uint16Array(array);

    this.keep_({ indices });
    return indices;
  }

  setAttribute(name: string, value: BufferAttribute) {
    this.attributes[name] = value;
  }

  setAttributes(attributes: Record<string, BufferAttribute>) {
    Object.keys(attributes).forEach((key) => {
      this.setAttribute(key, attributes[key]);
    });
  }

  clone() {
    const clone = new BufferGeometry();

    clone.attributes = this.attributes;
    clone.shape_ = this.shape_;
    clone.localMvMatrix = this.localMvMatrix;

    return clone;
  }

  rotateX(radians: number) {
    this.localMvMatrix = mat4.rotateX(this.localMvMatrix, this.localMvMatrix, radians);
  }

  rotateY(radians: number) {
    this.localMvMatrix = mat4.rotateY(this.localMvMatrix, this.localMvMatrix, radians);
  }

  rotateZ(radians: number) {
    this.localMvMatrix = mat4.rotateZ(this.localMvMatrix, this.localMvMatrix, radians);
  }

  translate(x: number, y: number, z: number) {
    this.localMvMatrix = mat4.translate(this.localMvMatrix, this.localMvMatrix, [x, y, z]);
  }

  scale(x: number, y: number, z: number) {
    this.localMvMatrix = mat4.scale(this.localMvMatrix, this.localMvMatrix, [x, y, z]);
  }
}
