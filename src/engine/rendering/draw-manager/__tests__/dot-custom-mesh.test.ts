/* eslint-disable dot-notation */
import { GlUtils } from '@app/engine/rendering/gl-utils';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

// The file under test uses a bare `glsl` tag with no import (it has no importers); supply a pass-through.
vi.hoisted(() => {
  (globalThis as unknown as { glsl: (s: TemplateStringsArray) => string }).glsl = (s) => s.join('');
});

const makeGl = () =>
  ({
    FRAMEBUFFER: 1,
    DEPTH_TEST: 2,
    TRIANGLES: 3,
    useProgram: vi.fn(),
    bindFramebuffer: vi.fn(),
    uniformMatrix3fv: vi.fn(),
    uniformMatrix4fv: vi.fn(),
    disable: vi.fn(),
    enable: vi.fn(),
    bindVertexArray: vi.fn(),
    drawArrays: vi.fn(),
  }) as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

let CustomMesh: typeof import('../.custom-mesh').CustomMesh;

beforeAll(async () => {
  ({ CustomMesh } = await import('../.custom-mesh'));
});

describe('CustomMesh.draw', () => {
  const setup = () => {
    const mesh = new CustomMesh();
    const gl = makeGl();

    mesh['gl_'] = gl;
    mesh['program_'] = 'PROG' as never;
    mesh['vao'] = 'VAO' as never;
    mesh['buffers_'].vertCount = 9;
    mesh.forceLoaded();
    mesh.update();

    return { mesh, gl };
  };

  it('draws nothing before the mesh is loaded', () => {
    const mesh = new CustomMesh();
    const gl = makeGl();

    mesh['gl_'] = gl;
    mesh.draw(mat4.create(), mat4.create());

    expect(gl.useProgram).not.toHaveBeenCalled();
    expect(gl.drawArrays).not.toHaveBeenCalled();
  });

  it('draws the triangles with depth testing toggled off and back on, without a target buffer', () => {
    const { mesh, gl } = setup();

    mesh.draw(mat4.create(), mat4.create());

    expect(gl.useProgram).toHaveBeenCalledWith('PROG');
    expect(gl.bindFramebuffer).not.toHaveBeenCalled();
    expect(gl.uniformMatrix4fv).toHaveBeenCalledTimes(3);
    expect(gl.drawArrays).toHaveBeenCalledWith(3, 0, 9);
    expect(gl.disable).toHaveBeenCalledWith(2);
    expect(gl.enable).toHaveBeenCalledWith(2);
    expect(gl.bindVertexArray).toHaveBeenLastCalledWith(null);
  });

  it('binds the target framebuffer when one is given', () => {
    const { mesh, gl } = setup();

    mesh.draw(mat4.create(), mat4.create(), 'FB' as never);

    expect(gl.bindFramebuffer).toHaveBeenCalledWith(1, 'FB');
  });
});

describe('CustomMesh.updateVertexList', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws while the mesh is not loaded', () => {
    const mesh = new CustomMesh();

    expect(() => mesh.updateVertexList(new Float32Array(3))).toThrow('CustomMesh not loaded');
  });

  it('rebuilds the buffers when the vertex count changes', () => {
    const mesh = new CustomMesh();
    const customMesh = vi.spyOn(GlUtils, 'customMesh').mockReturnValue({ combinedArray: [1, 2, 3], vertIndex: [0, 1, 2] } as never);

    mesh['gl_'] = makeGl();
    vi.spyOn(GlUtils, 'createArrayBuffer').mockReturnValue('ARR' as never);
    vi.spyOn(GlUtils, 'createElementArrayBuffer').mockReturnValue('ELE' as never);
    mesh.vertexList = new Float32Array(3);
    mesh.forceLoaded();

    const next = new Float32Array(6);

    mesh.updateVertexList(next);

    expect(mesh.vertexList).toBe(next);
    expect(customMesh).toHaveBeenCalledWith(next);
    expect(mesh['buffers_'].vertCount).toBe(3);
    expect(mesh['buffers_'].combinedBuf).toBe('ARR');
    expect(mesh['buffers_'].vertIndexBuf).toBe('ELE');
  });

  it('copies values in place and keeps the buffers when the count is unchanged', () => {
    const mesh = new CustomMesh();
    const customMesh = vi.spyOn(GlUtils, 'customMesh');
    const original = new Float32Array([1, 2, 3]);

    mesh.vertexList = original;
    mesh.forceLoaded();
    mesh.updateVertexList(new Float32Array([7, 8, 9]));

    expect(mesh.vertexList).toBe(original);
    expect(Array.from(original)).toEqual([7, 8, 9]);
    expect(customMesh).not.toHaveBeenCalled();
  });
});
