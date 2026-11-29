import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DepthManager } from '@app/engine/rendering/depth-manager';
import { SWATH_UNLIT_ALPHA_SCALE, SwathColors, SwathMesh } from '@app/engine/rendering/draw-manager/swath-mesh';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

// WebGL2 enum values (Khronos registry) for the constants the draw path uses.
const GL_CONST: Record<string, number> = {
  ARRAY_BUFFER: 34962,
  STATIC_DRAW: 35044,
  FLOAT: 5126,
  TRIANGLE_STRIP: 5,
  BLEND: 3042,
  DEPTH_TEST: 2929,
  POLYGON_OFFSET_FILL: 32823,
  SRC_ALPHA: 770,
  ONE_MINUS_SRC_ALPHA: 771,
  FRAMEBUFFER: 36160,
};

type Call = [string, ...unknown[]];

/** A recording WebGL2 stand-in: every method call is logged in order. */
const makeGl = () => {
  const calls: Call[] = [];
  let id = 0;
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_t, prop: string) => {
      if (prop in GL_CONST) {
        return GL_CONST[prop];
      }
      if (/^[A-Z0-9_]+$/u.test(prop)) {
        return prop;
      }

      return (...args: unknown[]) => {
        // Snapshot uniform vectors: the mesh reuses one scratch array between strips.
        calls.push([prop, ...args.map((a) => (prop === 'uniform4fv' && a instanceof Float32Array ? Float32Array.from(a) : a))]);
        switch (prop) {
          case 'isContextLost':
            return false;
          case 'getError':
            return 0;
          case 'getShaderParameter':
          case 'getProgramParameter':
            return true;
          case 'getAttribLocation':
            return 0;
          case 'getUniformLocation':
            return { uniform: args[1] };
          case 'createBuffer':
          case 'createVertexArray':
          case 'createShader':
          case 'createProgram':
            return { kind: prop, n: id++ };
          default:
            return undefined;
        }
      };
    },
  }) as unknown as WebGL2RenderingContext;

  return { gl, calls, named: (name: string) => calls.filter((c) => c[0] === name) };
};

const colors: SwathColors = {
  nadir: [0.1, 0.2, 0.3, 0.5],
  regard: [0.4, 0.5, 0.6, 0.8],
  fan: [1, 1, 1, 1],
};

const verts = (n: number): Float32Array => Float32Array.from({ length: n * 3 }, (_, i) => i + 1);

describe('SwathMesh GL contract (K13)', () => {
  beforeEach(() => setupStandardEnvironment());
  afterEach(() => vi.restoreAllMocks());

  const make = () => {
    const rec = makeGl();
    const mesh = new SwathMesh(colors);

    mesh.init(rec.gl);

    return { ...rec, mesh };
  };

  it('starts empty with no ranges and no vertices', () => {
    const { mesh } = make();

    expect(mesh.ranges).toEqual([]);
    expect(mesh.vertexCount).toBe(0);
    expect(mesh.vertices.length).toBe(0);
  });

  it('looks up every uniform the shader uses and compiles both shaders', () => {
    const { named } = make();
    const names = named('getUniformLocation').map((c) => c[2]);

    expect(names.sort()).toEqual(['logDepthBufFC', 'u_camMatrix', 'u_color', 'u_mvMatrix', 'u_pMatrix', 'u_rot', 'u_worldShift']);

    const sources = named('shaderSource').map((c) => c[2] as string);
    const vert = sources.find((s) => s.includes('a_position')) as string;
    const frag = sources.find((s) => s.includes('fragColor')) as string;

    expect(vert.trimStart().startsWith('#version 300 es')).toBe(true);
    expect(vert).toContain('a_position.x * u_rot.x - a_position.y * u_rot.y');
    expect(vert).toContain('a_position.x * u_rot.y + a_position.y * u_rot.x');
    expect(frag.trimStart().startsWith('#version 300 es')).toBe(true);
    expect(frag).toContain('fragColor = u_color');
  });

  it('creates an empty position buffer and a VAO exposing it as vec3 attribute 0', () => {
    const { calls, mesh } = make();
    const bufferData = calls.filter((c) => c[0] === 'bufferData');

    expect(bufferData).toHaveLength(1);
    expect(bufferData[0][1]).toBe(34962);
    expect((bufferData[0][2] as Float32Array).length).toBe(0);
    expect(bufferData[0][3]).toBe(35044);
    expect(mesh.vertices).toBeInstanceOf(Float32Array);

    // The upload goes to the buffer that was just created and bound.
    const upIdx = calls.findIndex((c) => c[0] === 'bufferData');

    expect(calls[upIdx - 1][0]).toBe('bindBuffer');
    expect(calls[upIdx - 1][1]).toBe(34962);
    expect((calls[upIdx - 1][2] as { kind: string }).kind).toBe('createBuffer');

    const vaoStart = calls.findIndex((c) => c[0] === 'createVertexArray');
    const seq = calls.slice(vaoStart).map((c) => c[0]);

    expect(seq).toEqual(['createVertexArray', 'bindVertexArray', 'bindBuffer', 'enableVertexAttribArray', 'vertexAttribPointer', 'bindVertexArray']);
    const vao = calls[vaoStart + 1];
    const buf = calls[vaoStart + 2];

    expect((vao[1] as { kind: string }).kind).toBe('createVertexArray');
    expect(buf[1]).toBe(34962);
    expect((buf[2] as { kind: string }).kind).toBe('createBuffer');
    expect(calls[vaoStart + 3]).toEqual(['enableVertexAttribArray', 0]);
    // size 3, FLOAT, not normalised, tightly packed, offset 0
    expect(calls[vaoStart + 4]).toEqual(['vertexAttribPointer', 0, 3, 5126, false, 0, 0]);
    expect(calls[vaoStart + 5]).toEqual(['bindVertexArray', null]);
  });

  it('rejects more than 32 000 vertices but accepts exactly 32 000', () => {
    const { mesh } = make();

    expect(() => mesh.setGeometry(new Float32Array(3), 32001, [])).toThrow('SwathMesh holds at most 32000 vertices');
    expect(() => mesh.setGeometry(new Float32Array(32000 * 3), 32000, [])).not.toThrow();
    expect(mesh.vertexCount).toBe(32000);
  });

  it('reallocates the GPU buffer when the geometry outgrows it', () => {
    const { calls, named, mesh } = make();
    const before = calls.length;
    const ranges = [{ first: 0, count: 4, kind: 'nadir' as const, lit: true }];

    mesh.setGeometry(verts(4), 4, ranges);
    const after = calls.slice(before);

    expect(after.map((c) => c[0])).toEqual(['bindBuffer', 'bufferData']);
    expect(after[0][1]).toBe(34962);
    expect((after[0][2] as { kind: string }).kind).toBe('createBuffer');
    expect(after[1][1]).toBe(34962);
    expect(Array.from(after[1][2] as Float32Array)).toEqual(Array.from(verts(4)));
    expect(after[1][3]).toBe(35044);
    expect(named('bufferSubData')).toHaveLength(0);
    expect(mesh.vertexCount).toBe(4);
    expect(mesh.ranges).toBe(ranges);
    expect(Array.from(mesh.vertices)).toEqual(Array.from(verts(4)));
  });

  it('updates in place with bufferSubData when the geometry fits, including exactly full', () => {
    const { calls, mesh } = make();

    mesh.setGeometry(verts(4), 4, []);

    // Same size (12 floats == capacity): must not reallocate.
    let before = calls.length;
    const same = Float32Array.from({ length: 12 }, (_, i) => 100 + i);

    mesh.setGeometry(same, 4, []);
    let after = calls.slice(before);

    expect(after.map((c) => c[0])).toEqual(['bindBuffer', 'bufferSubData']);
    expect((after[0][2] as { kind: string }).kind).toBe('createBuffer');
    expect(after[1][1]).toBe(34962);
    expect(after[1][2]).toBe(0);
    expect(Array.from(after[1][3] as Float32Array)).toEqual(Array.from(same));
    expect(after[1][4]).toBe(0);
    expect(after[1][5]).toBe(12);
    expect(Array.from(mesh.vertices)).toEqual(Array.from(same));

    // Smaller: only the first 2 vertices are copied, the count is 6 floats.
    before = calls.length;
    mesh.setGeometry(verts(6), 2, []);
    after = calls.slice(before);
    expect(after.map((c) => c[0])).toEqual(['bindBuffer', 'bufferSubData']);
    expect(after[1][5]).toBe(6);
    expect(Array.from(mesh.vertices.subarray(0, 6))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(mesh.vertexCount).toBe(2);
  });
});

describe('SwathMesh.draw (K13)', () => {
  const identity = mat4.create();
  const p = mat4.fromValues(1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1);
  const cam = mat4.fromValues(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1);
  const gmst = 0.7;

  beforeEach(() => {
    setupStandardEnvironment();
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst } as never);
    vi.spyOn(Scene.getInstance(), 'worldShift', 'get').mockReturnValue([10, 20, 30] as never);
  });
  afterEach(() => vi.restoreAllMocks());

  const ready = (cameraType = CameraType.CURRENT) => {
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType } as never);
    const rec = makeGl();
    const mesh = new SwathMesh(colors);

    mesh.init(rec.gl);
    mesh.setGeometry(verts(8), 8, [
      { first: 0, count: 4, kind: 'regard', lit: true },
      { first: 4, count: 4, kind: 'nadir', lit: false },
    ]);
    rec.calls.length = 0;

    return { ...rec, mesh };
  };

  const loc = (name: string) => ({ uniform: name });

  it('draws nothing when the mesh has no vertices', () => {
    const rec = makeGl();
    const mesh = new SwathMesh(colors);

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.CURRENT } as never);
    mesh.init(rec.gl);
    rec.calls.length = 0;
    mesh.draw(p, cam);
    expect(rec.calls).toEqual([]);
  });

  it('draws nothing before init', () => {
    const rec = makeGl();
    const mesh = new SwathMesh(colors);

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.CURRENT } as never);
    (mesh as unknown as { gl_: unknown }).gl_ = rec.gl;
    (mesh as unknown as { vertexCount: number }).vertexCount = 4;
    mesh.draw(p, cam);
    expect(rec.calls).toEqual([]);
  });

  it('draws nothing in flat-map mode', () => {
    const { calls, mesh } = ready(CameraType.FLAT_MAP);

    mesh.draw(p, cam);
    expect(calls).toEqual([]);
  });

  it('uploads the uniforms and draws each strip with its own colour', () => {
    const { calls, named, mesh } = ready();

    mesh.draw(p, cam);

    expect(named('useProgram')).toHaveLength(1);
    expect((named('useProgram')[0][1] as { kind: string }).kind).toBe('createProgram');
    expect(named('bindFramebuffer')).toHaveLength(0);

    const m4 = named('uniformMatrix4fv');
    const byName = (n: string) => m4.find((c) => (c[1] as { uniform: string }).uniform === n) as Call;

    expect(m4).toHaveLength(3);
    for (const c of m4) {
      expect(c[2]).toBe(false);
    }
    expect(Array.from(byName('u_mvMatrix')[3] as mat4)).toEqual(Array.from(identity));
    expect(byName('u_pMatrix')[3]).toBe(p);
    expect(byName('u_camMatrix')[3]).toBe(cam);

    expect(named('uniform2f')).toEqual([['uniform2f', loc('u_rot'), Math.cos(gmst), Math.sin(gmst)]]);
    expect(named('uniform3f')).toEqual([['uniform3f', loc('u_worldShift'), 10, 20, 30]]);
    expect(named('uniform1f')).toEqual([['uniform1f', loc('logDepthBufFC'), DepthManager.getConfig().logDepthBufFC]]);

    const colorCalls = named('uniform4fv').map((c) => Array.from(c[2] as Float32Array));

    expect(colorCalls).toHaveLength(2);
    // regard, lit: full alpha
    expect(colorCalls[0][0]).toBeCloseTo(0.4, 6);
    expect(colorCalls[0][1]).toBeCloseTo(0.5, 6);
    expect(colorCalls[0][2]).toBeCloseTo(0.6, 6);
    expect(colorCalls[0][3]).toBeCloseTo(0.8, 6);
    // nadir, unlit: alpha scaled by 0.4
    expect(SWATH_UNLIT_ALPHA_SCALE).toBe(0.4);
    expect(colorCalls[1][0]).toBeCloseTo(0.1, 6);
    expect(colorCalls[1][1]).toBeCloseTo(0.2, 6);
    expect(colorCalls[1][2]).toBeCloseTo(0.3, 6);
    expect(colorCalls[1][3]).toBeCloseTo(0.5 * 0.4, 6);
    for (const c of named('uniform4fv')) {
      expect(c[1]).toEqual(loc('u_color'));
    }

    expect(named('drawArrays')).toEqual([
      ['drawArrays', 5, 0, 4],
      ['drawArrays', 5, 4, 4],
    ]);

    // Strips are drawn inside the VAO, after the colour is set.
    const order = calls.map((c) => c[0]);

    expect(order.indexOf('bindVertexArray')).toBeLessThan(order.indexOf('drawArrays'));
    expect(order.lastIndexOf('bindVertexArray')).toBeGreaterThan(order.lastIndexOf('drawArrays'));
    expect(named('bindVertexArray').map((c) => c[1] === null)).toEqual([false, true]);
    expect(order.indexOf('uniform4fv')).toBeLessThan(order.indexOf('drawArrays'));
  });

  it('sets blending, depth test, polygon offset and depth mask while drawing, and restores them', () => {
    const { calls, named, mesh } = ready();

    mesh.draw(p, cam);

    expect(named('enable').map((c) => c[1])).toEqual([3042, 2929, 32823]);
    expect(named('blendFunc')).toEqual([['blendFunc', 770, 771]]);
    expect(named('polygonOffset')).toEqual([['polygonOffset', -1, -1]]);
    expect(named('depthMask')).toEqual([
      ['depthMask', false],
      ['depthMask', true],
    ]);
    expect(named('disable').map((c) => c[1])).toEqual([3042, 2929, 32823]);

    const order = calls.map((c) => c[0]);

    expect(order.indexOf('depthMask')).toBeLessThan(order.indexOf('drawArrays'));
    expect(order.lastIndexOf('depthMask')).toBeGreaterThan(order.lastIndexOf('drawArrays'));
    expect(order.indexOf('disable')).toBeGreaterThan(order.lastIndexOf('drawArrays'));
    expect(order.lastIndexOf('enable')).toBeLessThan(order.indexOf('drawArrays'));
  });

  it('binds the target framebuffer only when one is given', () => {
    const { named, mesh } = ready();
    const fb = { fb: true } as unknown as WebGLFramebuffer;

    mesh.draw(p, cam, fb);

    expect(named('bindFramebuffer')).toEqual([['bindFramebuffer', 36160, fb]]);
  });

  it('colours a lit nadir strip with the nadir colour at full alpha and an unlit regard strip dimmed', () => {
    const rec = makeGl();
    const mesh = new SwathMesh(colors);

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.CURRENT } as never);
    mesh.init(rec.gl);
    mesh.setGeometry(verts(4), 4, [
      { first: 0, count: 2, kind: 'nadir', lit: true },
      { first: 2, count: 2, kind: 'regard', lit: false },
    ]);
    rec.calls.length = 0;
    mesh.draw(p, cam);

    const c = rec.named('uniform4fv').map((x) => Array.from(x[2] as Float32Array));

    expect(c[0][3]).toBeCloseTo(0.5, 6);
    expect(c[0][0]).toBeCloseTo(0.1, 6);
    expect(c[1][3]).toBeCloseTo(0.8 * 0.4, 6);
    expect(c[1][0]).toBeCloseTo(0.4, 6);
  });
});
