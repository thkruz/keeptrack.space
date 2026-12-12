/* eslint-disable dot-notation */
import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { WorldMarkers } from '@app/engine/rendering/draw-manager/world-markers';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';
import { DepthManager } from '../../depth-manager';

type Gl = WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

const makeGl = (over: Record<string, unknown> = {}) =>
  ({
    VERTEX_SHADER: 'VS',
    FRAGMENT_SHADER: 'FS',
    COMPILE_STATUS: 'CS',
    LINK_STATUS: 'LS',
    ARRAY_BUFFER: 'AB',
    DYNAMIC_DRAW: 'DD',
    FLOAT: 'F',
    FRAMEBUFFER: 'FBO',
    BLEND: 'BLEND',
    SRC_ALPHA: 'SA',
    ONE_MINUS_SRC_ALPHA: 'OMSA',
    DEPTH_TEST: 'DT',
    LEQUAL: 'LEQ',
    POINTS: 'PTS',
    ALIASED_POINT_SIZE_RANGE: 'APSR',
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => 'PROG'),
    attachShader: vi.fn(),
    bindAttribLocation: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(),
    getUniformLocation: vi.fn((_p: unknown, name: string) => `loc:${name}`),
    getParameter: vi.fn(() => new Float32Array([1, 64])),
    createVertexArray: vi.fn(() => 'VAO'),
    createBuffer: vi.fn(() => 'BUF'),
    bindVertexArray: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    bufferSubData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    bindFramebuffer: vi.fn(),
    useProgram: vi.fn(),
    uniformMatrix4fv: vi.fn(),
    uniform3fv: vi.fn(),
    uniform1f: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    blendFunc: vi.fn(),
    depthFunc: vi.fn(),
    depthMask: vi.fn(),
    drawArrays: vi.fn(),
    ...over,
  }) as unknown as Gl;

describe('WorldMarkers.compileProgram_', () => {
  const compile = (gl: Gl) => new WorldMarkers()['compileProgram_'](gl, 'vertsrc', 'fragsrc');

  it('links a program from the two shaders, binding the four attributes and freeing the shaders', () => {
    const gl = makeGl();

    expect(compile(gl)).toBe('PROG');
    expect(gl.shaderSource).toHaveBeenCalledWith(expect.anything(), 'vertsrc');
    expect(gl.shaderSource).toHaveBeenCalledWith(expect.anything(), 'fragsrc');
    expect(gl.bindAttribLocation.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [0, 'a_position'],
      [1, 'a_size'],
      [2, 'a_color'],
      [3, 'a_shape'],
    ]);
    expect(gl.deleteShader).toHaveBeenCalledTimes(2);
    expect(gl.deleteProgram).not.toHaveBeenCalled();
  });

  it('returns null and deletes the shader when a shader fails to compile', () => {
    const gl = makeGl({ getShaderParameter: vi.fn(() => false) });

    expect(compile(gl)).toBeNull();
    expect(gl.deleteShader).toHaveBeenCalled();
    expect(gl.createProgram).not.toHaveBeenCalled();
  });

  it('returns null when a shader cannot be created', () => {
    const gl = makeGl({ createShader: vi.fn(() => null) });

    expect(compile(gl)).toBeNull();
    expect(gl.shaderSource).not.toHaveBeenCalled();
  });

  it('returns null when the program cannot be created', () => {
    const gl = makeGl({ createProgram: vi.fn(() => null) });

    expect(compile(gl)).toBeNull();
    expect(gl.attachShader).not.toHaveBeenCalled();
  });

  it('returns null and deletes the program when linking fails', () => {
    const gl = makeGl({ getProgramParameter: vi.fn(() => false) });

    expect(compile(gl)).toBeNull();
    expect(gl.deleteProgram).toHaveBeenCalledWith('PROG');
  });
});

describe('WorldMarkers.init', () => {
  it('stays unloaded when the program fails to build', () => {
    const markers = new WorldMarkers();
    const gl = makeGl({ createProgram: vi.fn(() => null) });

    markers.init(gl);

    expect(markers['isLoaded_']).toBe(false);
    expect(gl.createVertexArray).not.toHaveBeenCalled();
  });

  it('looks up the uniforms, caps point size at the GPU limit and lays out the four attributes', () => {
    const markers = new WorldMarkers();
    const gl = makeGl();

    markers.init(gl);

    expect(markers['isLoaded_']).toBe(true);
    expect(markers['program_']).toBe('PROG');
    expect(markers['uPMvCamMatrix_']).toBe('loc:u_pMvCamMatrix');
    expect(markers['uWorldOffset_']).toBe('loc:worldOffset');
    expect(markers['uLogDepthBufFC_']).toBe('loc:logDepthBufFC');
    expect(markers['maxPointSize_']).toBe(64);
    expect(gl.vertexAttribPointer.mock.calls.map((c) => [c[0], c[1], c[4], c[5]])).toEqual([
      [0, 3, 36, 0],
      [1, 1, 36, 12],
      [2, 4, 36, 16],
      [3, 1, 36, 32],
    ]);
    expect(gl.bufferData).toHaveBeenCalledWith('AB', 2 * 9 * 4, 'DD');
    expect(gl.bindVertexArray).toHaveBeenLastCalledWith(null);
  });

  it('keeps the default point size when the GPU reports no usable range', () => {
    const markers = new WorldMarkers();
    const before = markers['maxPointSize_'];

    markers.init(makeGl({ getParameter: vi.fn(() => new Float32Array([0, 0])) }));

    expect(markers['maxPointSize_']).toBe(before);
  });
});

describe('WorldMarkers.draw', () => {
  const sat = { id: 5, position: { x: 1, y: 2, z: 3 } };

  const make = (gl = makeGl()) => {
    const markers = new WorldMarkers();

    markers.init(gl);
    gl.bindFramebuffer.mockClear();

    return { markers, gl };
  };

  beforeEach(() => {
    settingsManager.isDrawSelectionGlow = true;
    settingsManager.observerMarkerLla = undefined as never;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.DEFAULT } as never);
    vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue(sat as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: 0 } as never);
    vi.spyOn(DepthManager, 'getConfig').mockReturnValue({ logDepthBufFC: 0.125 } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDrawSelectionGlow = false;
    settingsManager.observerMarkerLla = undefined as never;
  });

  it('draws nothing before init', () => {
    const markers = new WorldMarkers();

    markers.draw(mat4.create(), [0, 0, 0], null);

    expect(markers['isLoaded_']).toBe(false);
  });

  it('draws nothing when there is no marker to show', () => {
    const { markers, gl } = make();

    settingsManager.isDrawSelectionGlow = false;
    markers.draw(mat4.create(), [0, 0, 0], null);

    expect(gl.drawArrays).not.toHaveBeenCalled();
    expect(gl.bindFramebuffer).not.toHaveBeenCalled();
  });

  it('uploads one glow marker and draws one point with blending on and depth writes off', () => {
    const { markers, gl } = make();
    const m = mat4.create();

    markers.draw(m, [4, 5, 6], 'TGT' as never);

    expect(gl.bindFramebuffer).toHaveBeenCalledWith('FBO', 'TGT');
    expect(gl.useProgram).toHaveBeenCalledWith('PROG');
    expect(gl.uniformMatrix4fv).toHaveBeenCalledWith('loc:u_pMvCamMatrix', false, m);
    expect(gl.uniform3fv).toHaveBeenCalledWith('loc:worldOffset', [4, 5, 6]);
    expect(gl.uniform1f).toHaveBeenCalledWith('loc:logDepthBufFC', 0.125);
    expect(gl.depthMask).toHaveBeenNthCalledWith(1, false);
    expect(gl.drawArrays).toHaveBeenCalledWith('PTS', 0, 1);
    expect(gl.depthMask).toHaveBeenLastCalledWith(true);
    expect(gl.disable).toHaveBeenCalledWith('BLEND');

    const uploaded = gl.bufferSubData.mock.calls[0][2] as Float32Array;

    expect(uploaded).toHaveLength(9);
    expect(Array.from(uploaded.slice(0, 3))).toEqual([1, 2, 3]);
    expect(uploaded[4]).toBe(1);
    expect(uploaded[8]).toBe(0);
  });

  it('adds the observer pin as a second point and caps marker size at the GPU limit', () => {
    const { markers, gl } = make(makeGl({ getParameter: vi.fn(() => new Float32Array([1, 30])) }));

    settingsManager.observerMarkerLla = { lat: 10, lon: 20 } as never;
    markers.draw(mat4.create(), [0, 0, 0], null);

    expect(gl.drawArrays).toHaveBeenCalledWith('PTS', 0, 2);
    const uploaded = gl.bufferSubData.mock.calls[0][2] as Float32Array;

    expect(uploaded).toHaveLength(18);
    expect(uploaded[3]).toBeLessThanOrEqual(30);
    // The pin (second marker) is 52 px by design but is capped to the 30 px hardware limit.
    expect(uploaded[9 + 3]).toBe(30);
    expect(uploaded[9 + 8]).toBe(1);
  });

  it('falls back to a zero world offset when none is given', () => {
    const { markers, gl } = make();

    markers.draw(mat4.create(), undefined as never, null);

    expect(gl.uniform3fv).toHaveBeenCalledWith('loc:worldOffset', [0, 0, 0]);
  });
});
