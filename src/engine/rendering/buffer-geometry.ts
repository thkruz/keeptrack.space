import { settingsManager } from '@app/engine/core/engine-settings';
import { mat4 } from 'gl-matrix';
import { v4 as uuidv4 } from 'uuid';
import { BufferAttribute } from './buffer-attribute';
import { GlUtils } from './gl-utils';
import type { SceneryShape } from './three/scenery-types';
import { isThreeWanted } from './three/three-backend';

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
   * Allows for vertices to be re-used across multiple triangles; this is called using "indexed triangles".
   * Each triangle is associated with the indices of three vertices. This attribute therefore stores the index of each vertex for each triangular face.
   * If this attribute is not set, the {@link THREE.WebGLRenderer | renderer}  assumes that each three contiguous positions represent a single triangle.
   * @defaultValue `null`
   */
  index: WebGLBuffer;

  /**
   * Combination of geometry and uv buffers
   */
  combinedBuffer: WebGLBuffer;

  /**
   * The local model-view matrix for this object.
   */
  localMvMatrix = mat4.create();

  private shape_: Partial<SceneryShape> = {};

  /** Vertices and indices for three.js: another object after a change, null when three.js is off. */
  get sceneryShape(): { vertices: Float32Array; indices: Uint16Array | Uint32Array } | null {
    return this.shape_.vertices && this.shape_.indices ? (this.shape_ as SceneryShape) : null;
  }

  /** The arrays take a few MB in all, so they are kept only when three.js needs them. */
  private keep_(part: Partial<SceneryShape>): void {
    if (isThreeWanted(settingsManager?.isThreeEnabled ?? false)) {
      this.shape_ = { ...this.shape_, ...part };
    }
  }

  static id = -1;
  indexLength: number;
  /** GL enum for drawElements: gl.UNSIGNED_SHORT or gl.UNSIGNED_INT */
  indexType: number = 0x1403; // gl.UNSIGNED_SHORT
  attributes: Record<string, BufferAttribute>;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;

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

  /**
   * Initialize the vertex array object
   */
  initVao({ program }: { program: WebGLProgram }) {
    const gl = this.gl;

    gl.useProgram(program);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.combinedBuffer);

    for (const key in this.attributes) {
      if (!Object.hasOwn(this.attributes, key)) {
        continue;
      }
      const attribute = this.attributes[key];

      gl.enableVertexAttribArray(attribute.location);
      gl.vertexAttribPointer(attribute.location, attribute.vertices, gl.FLOAT, false, attribute.stride, attribute.offset);
    }

    if (this.index) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.index);
    }

    gl.bindVertexArray(null);
  }

  setCombinedBuffer(gl: WebGL2RenderingContext, array: number[] | Float32Array) {
    const vertices = array instanceof Float32Array ? array : new Float32Array(array);

    this.combinedBuffer = GlUtils.createArrayBuffer(gl, vertices);
    this.keep_({ vertices });
  }

  getCombinedBuffer() {
    return this.combinedBuffer;
  }

  setIndex(gl: WebGL2RenderingContext, array: number[] | Uint16Array | Uint32Array) {
    this.indexLength = array.length;

    if (array instanceof Uint16Array || array instanceof Uint32Array) {
      this.indexType = array instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      this.index = GlUtils.createElementArrayBuffer(gl, array);
      this.keep_({ indices: array });

      return;
    }

    // Use 32-bit indices when vertex count exceeds Uint16 range
    let maxVal = 0;

    for (let i = 0; i < array.length; i++) {
      if (array[i] > maxVal) {
        maxVal = array[i];
      }
    }

    const indices = maxVal > 65535 ? new Uint32Array(array) : new Uint16Array(array);

    this.indexType = maxVal > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    this.index = GlUtils.createElementArrayBuffer(gl, indices);
    this.keep_({ indices });
  }

  getIndex() {
    return this.index;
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
    clone.index = this.index;
    clone.indexLength = this.indexLength;
    clone.combinedBuffer = this.combinedBuffer;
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
