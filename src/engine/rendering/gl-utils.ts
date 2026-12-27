// import 'webgl-lint';
import { t7e } from '@app/engine/locales/keys';
import { vec3 } from 'gl-matrix';
import { errorManagerInstance } from '../utils/errorManager';
import { BufferAttribute } from './buffer-attribute';
import { GraphicsStartup } from './graphics-startup';
import { getInjectedFailure, updateTextureStatus } from './texture-load-registry';
import type { SurfaceShape } from './three/surface-types';

/** Retry policy for transient texture-fetch failures. */
const TEXTURE_RETRY_MAX_ATTEMPTS = 3;
const TEXTURE_RETRY_BACKOFFS_MS = [500, 1500];
const TEXTURE_RETRY_AFTER_CAP_MS = 5000;

export interface InitTextureOptions {
  /** Largest side to upload, in place of the device's normal limit (see GraphicsStartup). */
  maxImageSize?: number;
  /** Ask the GPU whether it had memory for the texture, and fail the load when it had not. Waits for the GPU once. */
  isMemoryChecked?: boolean;
}

export abstract class GlUtils {
  static isWebglLintEnabled = false;

  static tagObject(gl: WebGL2RenderingContext, obj, tag?: string) {
    if (GlUtils.isWebglLintEnabled && tag) {
      const ext = gl.getExtension('GMAN_debug_helper');

      ext.tagObject(obj, tag);
    }
  }

  static readonly PLANE_DIRECTIONS = {
    z: [0, 1, 2, 1, -1, 1],
    '-z': [0, 1, 2, -1, -1, -1],
    '-x': [2, 1, 0, 1, -1, -1],
    x: [2, 1, 0, -1, -1, 1],
    y: [0, 2, 1, 1, 1, 1],
    '-y': [0, 2, 1, 1, -1, -1],
  };

  static getCellsTypedArray = (size: number) => {
    let TYPED_ARRAY_TYPE: Uint8ArrayConstructor | Uint16ArrayConstructor | Uint32ArrayConstructor;

    if (size <= 255) {
      TYPED_ARRAY_TYPE = Uint8Array;
    } else if (size <= 65535) {
      TYPED_ARRAY_TYPE = Uint16Array;
    } else {
      TYPED_ARRAY_TYPE = Uint32Array;
    }

    return TYPED_ARRAY_TYPE;
  };

  /**
   * Assigns attributes to an attribute object.
   */
  public static assignAttributes(attribs: Record<string, BufferAttribute>, gl: WebGL2RenderingContext, program: WebGLProgram, attributes: string[]): void {
    attributes.forEach((attribute) => {
      attribs[attribute].location = gl.getAttribLocation(program, attribute);
    });
  }

  /**
   * Assigns uniforms to a uniform object.
   */
  public static assignUniforms(uniforms: Record<string, WebGLUniformLocation | null>, gl: WebGL2RenderingContext, program: WebGLProgram, uniformsList: string[]): void {
    uniformsList.forEach((uniform) => {
      const uniformLocation = gl.getUniformLocation(program, uniform);

      // TODO: We need to handle turning on uniforms better

      // Avoid crashing production immediately even if it might crash later.
      if (!uniformLocation) {
        if (window.location.hostname === 'localhost') {
          throw new Error(`Uniform ${uniform} not found in program ${program}`);
        } else {
          errorManagerInstance.warn(t7e('errorMsgs.Rendering.uniformNotFound').replace('{uniform}', uniform).replace('{program}', String(program)));
        }
      }

      uniforms[uniform] = uniformLocation as WebGLUniformLocation;
    });
  }

  /**
   * upload the data to the GPU
   */
  public static bindArrayBuffer(gl: WebGL2RenderingContext, buffer: WebGLBuffer, data: Float32Array | Uint16Array): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  }

  /**
   * Upload the buffer to the GPU and bind it to the current ARRAY_BUFFER
   */
  public static bindBufferDynamicDraw(gl: WebGL2RenderingContext, buffer: WebGLBuffer, data: Float32Array | Uint16Array): WebGLBuffer {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

    return buffer;
  }

  /**
   * Init a texture and load an image.
   *
   * Retries transient failures (5xx, 408, 429, network errors) up to TEXTURE_RETRY_MAX_ATTEMPTS - 1
   * times with exponential backoff. Other 4xx and AbortError fail immediately. Honors Retry-After,
   * capped at TEXTURE_RETRY_AFTER_CAP_MS.
   */
  static async initTexture(gl: WebGL2RenderingContext, url: string, options: InitTextureOptions = {}): Promise<WebGLTexture> {
    const texture = gl.createTexture();

    updateTextureStatus(url, { state: 'loading', attempts: 0, lastError: undefined });

    let attempts = 0;
    let lastErr: Error | null = null;
    let resp: Response | null = null;
    let blob: Blob | null = null;
    /*
     * Which step was in flight when it went wrong. `fetch` and `body` both surface as a bare
     * TypeError("Failed to fetch"), and decode failures read similarly, so without this the
     * failure message cannot distinguish "never connected" from "connected, body died" from
     * "got the bytes, could not decode them" - which is the difference between a network
     * problem, a truncated transfer, and an out-of-memory image.
     */
    let imgBitmap: ImageBitmap | undefined;
    let stage: 'upload' | 'fetch' | 'body' | 'decode' | 'img-fallback' = 'fetch';

    try {
      while (attempts < TEXTURE_RETRY_MAX_ATTEMPTS) {
        attempts += 1;
        resp = null;
        stage = 'fetch';
        try {
          // biome-ignore lint/performance/noAwaitInLoops: retry with backoff requires sequential awaits
          resp = await GlUtils.fetchTexture_(url, attempts > 1);
          if (resp.ok) {
            stage = 'body';
            /*
             * Read the body INSIDE the retry loop. A connection dropped mid-transfer, or a
             * truncated entry already sitting in the HTTP cache, rejects here rather than at
             * fetch() - and when this lived below the loop that was fatal on the first try,
             * so a large texture could fail permanently ("Failed to fetch") with no recovery.
             */
            blob = await resp.blob();
            break;
          }

          lastErr = new Error(`Failed to fetch image: ${url} (${resp.status})`);

          // 4xx: don't retry, the asset isn't going to magically appear. 408 and 429 ask for a retry.
          if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
            break;
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
          }
          if (err instanceof Error && err.name === 'AbortError') {
            throw err;
          }
          // TypeError is the canonical network-failure shape from fetch
          if (!(err instanceof TypeError)) {
            throw err;
          }
          lastErr = err;
          resp = null;
        }

        if (attempts < TEXTURE_RETRY_MAX_ATTEMPTS) {
          const retryAfterMs = GlUtils.parseRetryAfterMs_(resp);
          const delayMs =
            retryAfterMs !== null
              ? Math.min(retryAfterMs, TEXTURE_RETRY_AFTER_CAP_MS)
              : (TEXTURE_RETRY_BACKOFFS_MS[attempts - 1] ?? TEXTURE_RETRY_BACKOFFS_MS[TEXTURE_RETRY_BACKOFFS_MS.length - 1]);

          errorManagerInstance.debug(`initTexture retry ${attempts}/${TEXTURE_RETRY_MAX_ATTEMPTS - 1} for ${url} in ${delayMs}ms (${lastErr?.message ?? 'unknown'})`);
          updateTextureStatus(url, { state: 'retrying', attempts, lastError: lastErr?.message });
          await new Promise<void>((resolve) => {
            setTimeout(resolve, delayMs);
          });
        }
      }

      if (blob) {
        stage = 'decode';
        imgBitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', imageOrientation: 'none' });
      } else {
        /*
         * Every fetch attempt failed, so try the element loader before giving up. MEASURED on
         * a user's browser: same-origin responses over ~12 MB rejected at the body read on
         * every attempt (12.5/15/17.8 MB all failed in <60 ms, everything under 1.5 MB was
         * fine) while an <img> pointed at the identical URL decoded it in full. The element
         * path never materializes the body as a JS Blob, so it survives whatever refuses it.
         */
        stage = 'img-fallback';
        imgBitmap = await GlUtils.loadViaImageElement_(url).catch(() => {
          throw lastErr ?? new Error(`Failed to fetch image: ${url}`);
        });
      }

      stage = 'upload';
      const startup = GraphicsStartup.forContext(gl);

      if (startup) {
        imgBitmap = await startup.prepare(imgBitmap, options.maxImageSize);
      }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imgBitmap);

      if (GlUtils.isPowerOf2(imgBitmap.width) && GlUtils.isPowerOf2(imgBitmap.height)) {
        // power of 2: generate mipmaps and set trilinear filtering + repeat
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

        const ext = gl.getExtension('EXT_texture_filter_anisotropic');

        if (ext) {
          const maxAnisotropy = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);

          gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, maxAnisotropy);
        }

        gl.generateMipmap(gl.TEXTURE_2D);
      } else {
        // not power of 2: clamp and linear filtering. WebGL2 supports NPOT textures
        // (e.g. the 4000x2000 moon bump map), so this is intended and does not warn.

        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      }

      if (options.isMemoryChecked && gl.getError() === gl.OUT_OF_MEMORY) {
        gl.deleteTexture(texture);
        throw new Error('out of graphics memory');
      }

      updateTextureStatus(url, { state: 'loaded', attempts, lastError: undefined });

      return texture;
    } catch (err) {
      const cause = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const wrapped = new Error(`Failed to load image: ${url} [${stage} stage, ${attempts} attempt(s)] - ${cause}`);

      updateTextureStatus(url, { state: 'failed', attempts: Math.max(attempts, 1), lastError: wrapped.message });
      throw wrapped;
    } finally {
      imgBitmap?.close?.();
    }
  }

  /** Give up on the element fallback after this long so a silent <img> can't stall a boot. */
  private static readonly IMG_FALLBACK_TIMEOUT_MS = 30000;

  /**
   * Loads a texture through an `HTMLImageElement` instead of fetch + blob, then hands the
   * decoded element to `createImageBitmap` so the caller's upload path is unchanged.
   *
   * This exists because the two routes are not equivalent in practice: an `<img>` is decoded
   * by the browser internally and never exposes the body to script, so it keeps working in
   * situations where reading the same response into a Blob is refused. `crossOrigin` is set
   * because the result is uploaded to WebGL - a tainted image would throw on texImage2D.
   */
  private static loadViaImageElement_(url: string): Promise<ImageBitmap> {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => {
        img.src = '';
        reject(new Error(`<img> load timed out for ${url}`));
      }, GlUtils.IMG_FALLBACK_TIMEOUT_MS);

      img.crossOrigin = 'anonymous';
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`<img> load failed for ${url}`));
      };
      img.src = url;
    }).then((img) => createImageBitmap(img, { premultiplyAlpha: 'none', imageOrientation: 'none' }));
  }

  /**
   * Internal fetch hook that respects the dev-only failure-injection rules from
   * texture-load-registry. In production this just forwards to global fetch.
   *
   * @param isRetry Retries re-request with `cache: 'reload'`. A texture that fails
   *   repeatedly rather than transiently is usually a truncated or corrupt entry in the
   *   browser's HTTP cache (a dev server rewriting `dist/` mid-transfer poisons the profile
   *   for every later load, and that survives a hard reload). Retrying through the cache
   *   would just re-read the same bad bytes, so the retry has to go to the network.
   */
  private static fetchTexture_(url: string, isRetry = false): Promise<Response> {
    const injected = getInjectedFailure(url);

    if (injected) {
      if (injected.status === 'network') {
        return Promise.reject(new TypeError(`Synthetic network failure for ${url}`));
      }

      return Promise.resolve(new Response(`Synthetic failure for ${url}`, { status: injected.status, statusText: 'Synthetic Failure' }));
    }

    return isRetry ? fetch(url, { cache: 'reload' }) : fetch(url);
  }

  /** Parse Retry-After header (delta-seconds or HTTP-date) to milliseconds, or null if absent/invalid. */
  private static parseRetryAfterMs_(resp: Response | null): number | null {
    if (!resp) {
      return null;
    }
    const raw = resp.headers.get('Retry-After');

    if (!raw) {
      return null;
    }
    const seconds = Number.parseFloat(raw);

    if (Number.isFinite(seconds)) {
      // A numeric header is delta-seconds only; out-of-range values must not reach the date branch
      return seconds >= 0 ? seconds * 1000 : null;
    }
    const date = Date.parse(raw);

    if (!Number.isNaN(date)) {
      const delta = date - Date.now();

      return delta > 0 ? delta : 0;
    }

    return null;
  }

  static getBestTexture(textureMap: Record<string, WebGLTexture>): WebGLTexture {
    const qualityOrder = ['16k', '8k', '4k', '2k', '1k', '512'];

    for (const quality of qualityOrder) {
      const texture = textureMap[quality];

      if (texture) {
        return texture;
      }
    }

    // If no texture is found, return null
    return null as unknown as WebGLTexture;
  }

  /**
   * Deteremine if a number is a power of 2.
   */
  static isPowerOf2(value: number): boolean {
    return (value & (value - 1)) === 0;
  }

  /**
   * Binds an image to a texture.
   */
  public static bindImageToTexture(gl: WebGL2RenderingContext, texture: WebGLTexture, img: HTMLImageElement): void {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

    if (GlUtils.isPowerOf2(img.width) && GlUtils.isPowerOf2(img.height)) {
      // Yes, it's a power of 2. Generate mips. Set up trilinear filtering (mipmap + linear)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      // Repeat the texture if it's a power of 2
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

      const ext = gl.getExtension('EXT_texture_filter_anisotropic');

      if (ext) {
        const maxAnisotropy = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);

        gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, maxAnisotropy);
      }

      // Generate mipmaps
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      // Not a power of 2 (valid in WebGL2, so no warning). Turn off mips and set wrapping to clamp to edge
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
  }

  /**
   * Calculates the normals for a 3d mesh.
   * @param vertices
   * @returns
   */
  public static calculateNormals(vertices: Float32Array, indices: number[]): number[] {
    const normals: number[] = new Array(vertices.length).fill(0);

    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3;
      const b = indices[i + 1] * 3;
      const c = indices[i + 2] * 3;

      const edge1 = GlUtils.subtract([vertices[b], vertices[b + 1], vertices[b + 2]], [vertices[a], vertices[a + 1], vertices[a + 2]]);
      const edge2 = GlUtils.subtract([vertices[c], vertices[c + 1], vertices[c + 2]], [vertices[a], vertices[a + 1], vertices[a + 2]]);
      const normal = GlUtils.crossProduct(edge1, edge2);

      normals[a] += normal[0];
      normals[a + 1] += normal[1];
      normals[a + 2] += normal[2];
      normals[b] += normal[0];
      normals[b + 1] += normal[1];
      normals[b + 2] += normal[2];
      normals[c] += normal[0];
      normals[c + 1] += normal[1];
      normals[c + 2] += normal[2];
    }

    for (let i = 0; i < normals.length; i += 3) {
      const x = normals[i];
      const y = normals[i + 1];
      const z = normals[i + 2];
      const length = Math.sqrt(x * x + y * y + z * z);

      normals[i] /= length;
      normals[i + 1] /= length;
      normals[i + 2] /= length;
    }

    return normals;
  }

  /**
   * Calculates the vertex indices for a 3d mesh.
   * @param vertices
   */
  public static calculateTriangleIndices(): number[] {
    const indices: number[] = [];

    // Define the indices for each face of the cube
    const faceIndices = [
      [0, 1, 2, 0, 2, 3], // front
      [4, 5, 6, 4, 6, 7], // back
      [8, 9, 10, 8, 10, 11], // top
      [12, 13, 14, 12, 14, 15], // bottom
      [16, 17, 18, 16, 18, 19], // right
      [20, 21, 22, 20, 22, 23], // left
    ];

    // Loop through each face and add its indices to the list
    for (let i = 0; i < faceIndices.length; i++) {
      const face = faceIndices[i];

      for (let j = 0; j < face.length; j++) {
        indices.push(face[j] + i * 4);
      }
    }

    return indices;
  }

  /**
   * Create an array buffer and upload the data to the GPU
   */
  public static createArrayBuffer(gl: WebGL2RenderingContext, data: Float32Array | Uint16Array): WebGLBuffer {
    const buffer = gl.createBuffer();

    GlUtils.bindArrayBuffer(gl, buffer, data);

    return buffer;
  }

  /**
   * Create an array element buffer and upload the data to the GPU
   */
  public static createElementArrayBuffer(gl: WebGL2RenderingContext, data: Uint8Array | Uint16Array | Uint32Array): WebGLBuffer {
    const buffer = gl.createBuffer();

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW);

    return buffer;
  }

  static createRadarDomeVertices(minRange: number, maxRange: number, minEl: number, maxEl: number, minAz: number, maxAz: number) {
    const combinedArray = [] as number[];
    const indices = [] as number[];
    const elevationExtent = maxEl - minEl;
    let azimuthExtent = maxAz - minAz;

    if (minAz > maxAz) {
      azimuthExtent += 360;
    }

    const elevationSteps = 40; // You can adjust this value for more or less detail
    const azimuthSteps = 40; // You can adjust this value for more or less detail

    // Create positions first
    const positions: number[][] = [];
    const normals: number[][] = [];

    for (let e = 0; e <= elevationSteps; e++) {
      for (let a = 0; a <= azimuthSteps; a++) {
        const elevation = (((e / elevationSteps) * elevationExtent + minEl) * Math.PI) / 180;
        const azimuthFraction = a / azimuthSteps;
        const currentAzimuth = ((azimuthFraction * azimuthExtent + minAz) * Math.PI) / 180;

        const sinElevation = Math.sin(elevation);
        const cosElevation = Math.cos(elevation);
        const sinAzimuth = Math.sin(currentAzimuth);
        const cosAzimuth = Math.cos(currentAzimuth);

        for (const range of [minRange, maxRange]) {
          const x = range * sinAzimuth * cosElevation;
          const y = range * sinElevation;
          const z = range * cosAzimuth * cosElevation;

          positions.push([x, y, z]);
          normals.push([0, 0, 0]); // Placeholder for normals, to be calculated
        }
      }
    }

    // Indices and normals
    for (let e = 0; e < elevationSteps; e++) {
      for (let a = 0; a < azimuthSteps; a++) {
        for (const rangeIdx of [0, 1]) {
          const idx0 = ((e + 0) * (azimuthSteps + 1) + a + 0) * 2 + rangeIdx;
          const idx1 = ((e + 0) * (azimuthSteps + 1) + a + 1) * 2 + rangeIdx;
          const idx2 = ((e + 1) * (azimuthSteps + 1) + a + 0) * 2 + rangeIdx;
          const idx3 = ((e + 1) * (azimuthSteps + 1) + a + 1) * 2 + rangeIdx;

          // Create two triangles for each rectangle
          indices.push(idx0, idx1, idx2);
          indices.push(idx1, idx3, idx2);

          // Calculate normals for the two triangles and add them to normals array
          for (const [i0, i1, i2] of [
            [idx0, idx1, idx2],
            [idx1, idx3, idx2],
          ]) {
            const v0 = positions[i0];
            const v1 = positions[i1];
            const v2 = positions[i2];
            const edge1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
            const edge2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
            const normal = [edge1[1] * edge2[2] - edge1[2] * edge2[1], edge1[2] * edge2[0] - edge1[0] * edge2[2], edge1[0] * edge2[1] - edge1[1] * edge2[0]];
            const length = Math.sqrt(normal[0] ** 2 + normal[1] ** 2 + normal[2] ** 2);

            normal.forEach((value, index) => {
              normal[index] = value / length;
            });
            normals[i0] = normals[i0].map((value, index) => value + normal[index]);
            normals[i1] = normals[i1].map((value, index) => value + normal[index]);
            normals[i2] = normals[i2].map((value, index) => value + normal[index]);
          }
        }
      }
    }

    // Normalize normals
    normals.forEach((normal) => {
      const length = Math.sqrt(normal[0] ** 2 + normal[1] ** 2 + normal[2] ** 2);

      normal.forEach((value, index) => {
        normal[index] = value / length;
      });
    });

    // Combine positions and normals
    for (let i = 0; i < positions.length; i += 3) {
      combinedArray.push(positions[i][0], positions[i][1], positions[i][2]);
      combinedArray.push(normals[i][0], normals[i][1], normals[i][2]);
    }

    return {
      combinedArray,
      vertIndex: indices,
    };
  }

  /**
   * Creates a sphere with the given radius, latitudinal bands, and longitudinal bands.
   */
  public static createSphere(radius: number, latBands: number, longBands: number, isSkipTexture = false): { combinedArray: number[]; vertIndex: number[] } {
    // generate a uvsphere bottom up, CCW order
    const combinedArray = [] as number[];

    for (let lat = 0; lat <= latBands; lat++) {
      const latAngle = (Math.PI / latBands) * lat - Math.PI / 2;
      const diskRadius = Math.cos(Math.abs(latAngle));
      const z = Math.sin(latAngle);

      for (let lon = 0; lon <= longBands; lon++) {
        // add an extra vertex for texture funness
        const lonAngle = ((Math.PI * 2) / longBands) * lon;
        const x = Math.cos(lonAngle) * diskRadius;
        const y = Math.sin(lonAngle) * diskRadius;
        /*
         * console.log('i: ' + i + '    LON: ' + lonAngle * RAD2DEG + ' X: ' + x + ' Y: ' + y)
         * mercator cylindrical projection (simple angle interpolation)
         */
        const v = 1 - lat / latBands;
        const u = 0.5 + lon / longBands; // may need to change to move map

        /*
         * console.log('u: ' + u + ' v: ' + v);
         * normals: should just be a vector from center to point (aka the point itself!
         */
        combinedArray.push(x * radius);
        combinedArray.push(y * radius);
        combinedArray.push(z * radius);
        combinedArray.push(x);
        combinedArray.push(y);
        combinedArray.push(z);

        // Some objects don't need texture mapping
        if (!isSkipTexture) {
          combinedArray.push(u);
          combinedArray.push(v);
        }
      }
    }

    // ok let's calculate vertex draw orders.... indiv triangles
    const vertIndex = [] as number[];

    for (let lat = 0; lat < latBands; lat++) {
      // this is for each QUAD, not each vertex, so <
      for (let lon = 0; lon < longBands; lon++) {
        const blVert = lat * (longBands + 1) + lon; // there's longBands + 1 verts in each horizontal band
        const brVert = blVert + 1;
        const tlVert = (lat + 1) * (longBands + 1) + lon;
        const trVert = tlVert + 1;
        /*
         * DEBUG:
         * console.log('bl: ' + blVert + ' br: ' + brVert +  ' tl: ' + tlVert + ' tr: ' + trVert);
         */

        vertIndex.push(blVert);
        vertIndex.push(brVert);
        vertIndex.push(tlVert);

        vertIndex.push(tlVert);
        vertIndex.push(trVert);
        vertIndex.push(brVert);
      }
    }

    return { combinedArray, vertIndex };
  }

  public static crossProduct(a: number[], b: number[]): number[] {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }

  /**
   * Creates a box with the given width, length, and height.
   */
  /** Drops the normals from interleaved positions and normals, for the three.js layer. */
  public static toSurfaceShape({ combinedArray, vertIndex }: { combinedArray: ArrayLike<number>; vertIndex: ArrayLike<number> }): SurfaceShape {
    const vertices = new Float32Array(combinedArray.length / 2);

    for (let i = 0; i < vertices.length / 3; i++) {
      vertices[i * 3] = combinedArray[i * 6];
      vertices[i * 3 + 1] = combinedArray[i * 6 + 1];
      vertices[i * 3 + 2] = combinedArray[i * 6 + 2];
    }

    return { vertices, indices: new Uint16Array(vertIndex), version: 0 };
  }

  public static cube() {
    // prettier-ignore
    const vertices = [
      /*
       * x,    y,    z
       * front face (z: +1)
       */
      1.0,
      1.0,
      1.0, // top right
      -1.0,
      1.0,
      1.0, // top left
      -1.0,
      -1.0,
      1.0, // bottom left
      1.0,
      -1.0,
      1.0, // bottom right
      // right face (x: +1)
      1.0,
      1.0,
      -1.0, // top right
      1.0,
      1.0,
      1.0, // top left
      1.0,
      -1.0,
      1.0, // bottom left
      1.0,
      -1.0,
      -1.0, // bottom right
      // top face (y: +1)
      1.0,
      1.0,
      -1.0, // top right
      -1.0,
      1.0,
      -1.0, // top left
      -1.0,
      1.0,
      1.0, // bottom left
      1.0,
      1.0,
      1.0, // bottom right
      // left face (x: -1)
      -1.0,
      1.0,
      1.0, // top right
      -1.0,
      1.0,
      -1.0, // top left
      -1.0,
      -1.0,
      -1.0, // bottom left
      -1.0,
      -1.0,
      1.0, // bottom right
      // bottom face (y: -1)
      1.0,
      -1.0,
      1.0, // top right
      -1.0,
      -1.0,
      1.0, // top left
      -1.0,
      -1.0,
      -1.0, // bottom left
      1.0,
      -1.0,
      -1.0, // bottom right
      // back face (z: -1)
      -1.0,
      1.0,
      -1.0, // top right
      1.0,
      1.0,
      -1.0, // top left
      1.0,
      -1.0,
      -1.0, // bottom left
      -1.0,
      -1.0,
      -1.0, // bottom right
    ];

    // prettier-ignore
    const normals = [
      0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0,

      1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0,

      0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0,

      -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0,

      0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0,

      0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0,
    ];

    // prettier-ignore
    const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23];

    const combinedArray = [] as number[];

    for (let i = 0; i < vertices.length; i += 3) {
      combinedArray.push(vertices[i], vertices[i + 1], vertices[i + 2]);
      combinedArray.push(normals[i], normals[i + 1], normals[i + 2]);
    }

    return {
      combinedArray,
      vertIndex: indices,
    };
  }

  public static ellipsoidFromCovariance(radii: vec3) {
    const latitudeBands = 12;
    const longitudeBands = 24;

    const vertices = [] as number[];
    const normals = [] as number[];
    const indices = [] as number[];

    for (let latNumber = 0; latNumber <= latitudeBands; latNumber++) {
      const theta = (latNumber * Math.PI) / latitudeBands;
      const sinTheta = Math.sin(theta);
      const cosTheta = Math.cos(theta);

      for (let longNumber = 0; longNumber <= longitudeBands; longNumber++) {
        const phi = (longNumber * 2 * Math.PI) / longitudeBands;
        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);

        const x = cosPhi * sinTheta;
        const y = cosTheta;
        const z = sinPhi * sinTheta;

        const normal = vec3.fromValues(x, y, z);

        vec3.normalize(normal, normal);

        vertices.push(radii[0] * x, radii[1] * y, radii[2] * z);
        normals.push(normal[0], normal[1], normal[2]);
      }
    }

    for (let latNumber = 0; latNumber < latitudeBands; latNumber++) {
      for (let longNumber = 0; longNumber < longitudeBands; longNumber++) {
        const first = latNumber * (longitudeBands + 1) + longNumber;
        const second = first + longitudeBands + 1;

        indices.push(first, second, first + 1);
        indices.push(second, second + 1, first + 1);
      }
    }

    const combinedArray = [] as number[];

    for (let i = 0; i < vertices.length; i += 3) {
      combinedArray.push(vertices[i], vertices[i + 1], vertices[i + 2]);
      combinedArray.push(normals[i], normals[i + 1], normals[i + 2]);
    }

    return {
      combinedArray,
      vertIndex: indices,
    };
  }

  public static customMesh(vertices: Float32Array) {
    // Calculate indices
    const indices = this.calculateTriangleIndices();

    // Calculate normals
    const normals = this.calculateNormals(vertices, indices);

    // Combine arrays
    const combinedArray = [] as number[];

    for (let i = 0; i < vertices.length; i += 3) {
      combinedArray.push(vertices[i], vertices[i + 1], vertices[i + 2]);
      combinedArray.push(normals[i], normals[i + 1], normals[i + 2]);
    }

    return {
      combinedArray,
      vertIndex: indices,
    };
  }

  static flattenVec3(vertices: { x: number; y: number; z: number }[]) {
    return vertices.reduce((acc, cur) => {
      acc.push(cur.x, cur.y, cur.z);

      return acc;
    }, [] as number[]);
  }

  public static subtract(a: number[], b: number[]): number[] {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  }
}
