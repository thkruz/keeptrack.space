import { GL } from '@app/engine/rendering/webgpu/gl-objects';
import { translateProgram } from '@app/engine/rendering/webgpu/glsl-translator';
import { createCompatibilityContext, WebGpuGlContext } from '@app/engine/rendering/webgpu/webgpu-gl-context';
import { WebGpuSession } from '../webgpu-session';
import { createFakeGpu, settle, stubGpuConstants } from './fixtures/fake-gpu';

const setup = () => {
  const fake = createFakeGpu();
  const session = new WebGpuSession(fake.canvas, fake.context, fake.device, null);
  const gl = new WebGpuGlContext(session);

  const texture = () => fake.device.createTexture({ format: 'rgba8unorm', size: [8, 8], usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const owner = { attachments: vi.fn(() => ({ color: texture(), multisampled: texture(), depth: texture() })), requestPresent: vi.fn() };
  gl.attachCanvas(owner);
  return { gl, owner, ...fake };
};

beforeEach(stubGpuConstants);
afterEach(() => vi.unstubAllGlobals());

it('attaches KeepTrack compatibility without loading GLSL or allocating legacy draw resources', async () => {
  vi.stubGlobal('__EDITION__', 'pro');
  const { canvas, context, device } = createFakeGpu();
  const session = new WebGpuSession(canvas, context, device, null);
  const buffers = vi.spyOn(device, 'createBuffer');
  const modules = vi.spyOn(device, 'createShaderModule');
  const gl = await createCompatibilityContext(session, '/');
  const program = gl.createProgram();

  gl.linkProgram(program);
  expect(program.isLinked).toBe(false);
  expect(program.log).toContain('Legacy GLSL compilation is disabled');
  expect(buffers).not.toHaveBeenCalled();
  expect(modules).not.toHaveBeenCalled();
});

describe('WebGpuGlContext.readPixels', () => {
  const read = (gl: WebGpuGlContext, x: number, y: number, width = 2, height = 2): number[] => {
    const out = new Uint8Array(width * height * 4).fill(99);

    gl.readPixels(x, y, width, height, GL.RGBA, GL.UNSIGNED_BYTE, out);

    return [...new Set(out)];
  };

  it('returns zeros before any read finished, then the last finished read of the same area', async () => {
    const { gl } = setup();

    expect(read(gl, 1, 1)).toEqual([0]);
    await settle();
    expect(read(gl, 1, 1)).toEqual([1]);
    await settle();
    expect(read(gl, 1, 1)).toEqual([2]);
  });

  it.each([
    ['x', 2, 1, 2, 2],
    ['y', 1, 2, 2, 2],
    ['width', 1, 1, 3, 2],
    ['height', 1, 1, 2, 3],
  ])('returns zeros when only %s differs from the finished read', async (_name, x, y, width, height) => {
    const { gl } = setup();

    read(gl, 1, 1);
    await settle();

    expect(read(gl, x, y, width, height)).toEqual([0]);
  });

  it('serves two areas of the same size that are read in turn', async () => {
    const { gl } = setup();

    read(gl, 1, 1);
    read(gl, 5, 5);
    await settle();

    expect(read(gl, 1, 1)).not.toEqual([0]);
    expect(read(gl, 5, 5)).not.toEqual([0]);
  });

  it('forgets a read that is too old, and the oldest place when it keeps too many', async () => {
    const { gl } = setup();
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);

    read(gl, 1, 1);
    await settle();
    now.mockReturnValue(4000);
    expect(read(gl, 1, 1)).toEqual([0]);
    await settle();
    for (let i = 0; i < 32; i++) {
      read(gl, i % 8, 2 + Math.floor(i / 8));
    }
    await settle();
    expect(read(gl, 1, 1)).toEqual([0]);
    expect(read(gl, 7, 5)).not.toEqual([0]);
    now.mockRestore();
  });

  it('fills a pixel pack buffer that getBufferSubData reads after the fence signals', async () => {
    const { gl } = setup();
    const buffer = gl.createBuffer();

    gl.bindBuffer(GL.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(GL.PIXEL_PACK_BUFFER, 16, GL.STREAM_READ);
    gl.readPixels(0, 0, 2, 2, GL.RGBA, GL.UNSIGNED_BYTE, 0);
    const sync = gl.fenceSync();

    expect(gl.clientWaitSync(sync)).toBe(GL.TIMEOUT_EXPIRED);
    await settle();
    expect(gl.clientWaitSync(sync)).toBe(GL.ALREADY_SIGNALED);

    const out = new Uint8Array(16);

    gl.getBufferSubData(GL.PIXEL_PACK_BUFFER, 0, out);
    expect([...new Set(out)]).toEqual([1]);
  });
});

describe('WebGpuGlContext.getBufferSubData', () => {
  it('returns the data written with bufferData and bufferSubData, from the byte offset', () => {
    const { gl } = setup();

    gl.bindBuffer(GL.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(GL.ARRAY_BUFFER, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), GL.STATIC_DRAW);
    gl.bufferSubData(GL.ARRAY_BUFFER, 2, new Uint8Array([30, 40]));
    const out = new Uint8Array(4);

    gl.getBufferSubData(GL.ARRAY_BUFFER, 1, out);

    expect([...out]).toEqual([2, 30, 40, 5]);
  });

  it('writes only the range given by outOffset and length', () => {
    const { gl } = setup();

    gl.bindBuffer(GL.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(GL.ARRAY_BUFFER, new Uint8Array([1, 2, 3, 4]), GL.STATIC_DRAW);
    const out = new Uint8Array([9, 9, 9, 9]);

    gl.getBufferSubData(GL.ARRAY_BUFFER, 0, out, 1, 2);

    expect([...out]).toEqual([9, 1, 2, 9]);
  });

  it('zero-fills when no buffer is bound or no copy of it is kept', () => {
    const { gl } = setup();
    const unbound = new Uint8Array([9, 9]);
    const floats = new Float32Array([9, 9]);

    gl.getBufferSubData(GL.ARRAY_BUFFER, 0, unbound);
    gl.bindBuffer(GL.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(GL.ARRAY_BUFFER, new Float32Array([1, 2]), GL.STATIC_DRAW);
    gl.getBufferSubData(GL.ARRAY_BUFFER, 0, floats);

    expect([...unbound]).toEqual([0, 0]);
    expect([...floats]).toEqual([0, 0]);
  });
});

describe('WebGpuGlContext device loss', () => {
  it('reports the context lost and fires webglcontextlost once when the reason is unknown', async () => {
    const { gl, canvas, lose } = setup();
    const onLost = vi.fn();

    canvas.addEventListener('webglcontextlost', onLost);
    expect(gl.isContextLost()).toBe(false);
    lose('unknown');
    await settle();

    expect(gl.isContextLost()).toBe(true);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect((onLost.mock.calls[0][0] as Event).cancelable).toBe(true);
  });

  it('fires the event for a destroyed device too, but waits while the page is left', async () => {
    const { gl, canvas, lose } = setup();
    const other = setup();
    const onLost = vi.fn();
    const onOtherLost = vi.fn();

    other.canvas.addEventListener('webglcontextlost', onOtherLost);
    other.lose('destroyed');
    await settle();
    expect(onOtherLost).toHaveBeenCalledTimes(1);

    canvas.addEventListener('webglcontextlost', onLost);
    window.dispatchEvent(new Event('pagehide'));
    lose('destroyed');
    await settle();
    expect(gl.isContextLost()).toBe(true);
    expect(onLost).not.toHaveBeenCalled();

    // Back from the back/forward cache: the user sees a page that cannot draw.
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('pageshow'));
    expect(onLost).toHaveBeenCalledTimes(1);
  });
});

describe('WebGpuGlContext canvas compatibility', () => {
  it('borrows attachments only for legacy drawing and leaves presentation to Three.js', () => {
    const { gl, owner, canvas } = setup();
    gl.flushCanvas(true);
    expect(owner.attachments).not.toHaveBeenCalled();
    gl.clear(GL.COLOR_BUFFER_BIT);
    gl.flushCanvas(true);
    expect(owner.requestPresent).toHaveBeenCalled();
    const first = owner.attachments.mock.results[0].value;
    canvas.width = 16;
    gl.clear(GL.DEPTH_BUFFER_BIT);
    expect(owner.attachments).toHaveBeenCalledTimes(2);
    expect(first.color.destroy).not.toHaveBeenCalled();
  });
  it('reacquires the attachments after a capture restores the same dimensions', () => {
    const { gl, owner } = setup();
    gl.clear(GL.COLOR_BUFFER_BIT);
    const before = owner.attachments.mock.results[0].value;
    gl.releaseCanvas();
    gl.clear(GL.COLOR_BUFFER_BIT);
    const after = owner.attachments.mock.results[1].value;
    expect(owner.attachments).toHaveBeenCalledTimes(2);
    expect(after.color).not.toBe(before.color);
    expect(after.depth).not.toBe(before.depth);
  });
  it('ends a pass that is still open on a framebuffer before it opens its own', () => {
    const { gl, device } = setup();
    const create = device.createCommandEncoder.bind(device);
    let open = 0;
    let most = 0;

    vi.spyOn(device, 'createCommandEncoder').mockImplementation(() => {
      const encoder = create();
      const begin = encoder.beginRenderPass.bind(encoder);

      encoder.beginRenderPass = (descriptor) => {
        const pass = begin(descriptor);

        most = Math.max(most, ++open);
        pass.end = () => {
          open--;

          return undefined;
        };

        return pass;
      };

      return encoder;
    });
    // The first picture settles the canvas, so the next one has nothing to resolve.
    gl.flushCanvas(true);
    const texture = gl.createTexture();

    gl.bindTexture(GL.TEXTURE_2D, texture);
    gl.texImage2D(GL.TEXTURE_2D, 0, GL.RGBA8, 4, 4, 0, GL.RGBA, GL.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(GL.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(GL.FRAMEBUFFER, GL.COLOR_ATTACHMENT0, GL.TEXTURE_2D, texture, 0);
    gl.enable(GL.SCISSOR_TEST);
    gl.scissor(0, 0, 2, 2);
    gl.clear(GL.COLOR_BUFFER_BIT);
    expect(open).toBe(1);
    gl.flushCanvas(true);

    expect(most).toBe(1);
    expect(open).toBe(0);
  });
});

describe('WebGpuGlContext state getters', () => {
  it('returns the viewport that was set, and the canvas size before that', () => {
    const { gl } = setup();

    expect([...(gl.getParameter(GL.VIEWPORT) as Int32Array)]).toEqual([0, 0, 8, 8]);
    gl.viewport(1, 2, 3, 4);
    expect([...(gl.getParameter(GL.VIEWPORT) as Int32Array)]).toEqual([1, 2, 3, 4]);
  });

  it('tracks blend enable', () => {
    const { gl } = setup();

    expect(gl.isEnabled(GL.BLEND)).toBe(false);
    gl.enable(GL.BLEND);
    expect(gl.isEnabled(GL.BLEND)).toBe(true);
    expect(gl.getParameter(GL.BLEND)).toBe(true);
    gl.disable(GL.BLEND);
    expect(gl.isEnabled(GL.BLEND)).toBe(false);
  });

  it('tracks the active texture unit and the current program', () => {
    const { gl } = setup();
    const program = gl.createProgram();

    gl.activeTexture(GL.TEXTURE0 + 3);
    gl.useProgram(program);
    expect(gl.getParameter(GL.ACTIVE_TEXTURE)).toBe(GL.TEXTURE0 + 3);
    expect(gl.getParameter(GL.CURRENT_PROGRAM)).toBe(program);
    gl.useProgram(null);
    expect(gl.getParameter(GL.CURRENT_PROGRAM)).toBeNull();
  });
});

describe('WebGpuGlContext.getActiveUniform', () => {
  const link = () => {
    const { canvas, context, device } = createFakeGpu();
    const session = new WebGpuSession(canvas, context, device, null);
    const gl = new WebGpuGlContext(session, (vertex, fragment, bound) => translateProgram(vertex, fragment, () => '', bound));
    const program = gl.createProgram();
    const add = (type: number, source: string) => {
      const shader = gl.createShader(type);

      gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    };

    add(GL.VERTEX_SHADER, 'layout(location=0) in vec3 p;\nuniform mat4 vp;\nvoid main(){gl_Position=vp*vec4(p,1.);}');
    add(GL.FRAGMENT_SHADER, 'uniform vec2 tires[6];\nuniform sampler2D grain;\nout vec4 color;\nvoid main(){color=vec4(texture(grain,tires[0]).r+tires[5].x);}');
    gl.linkProgram(program);

    return { gl, program };
  };

  it('lists plain uniforms, arrays under their first element, then samplers', () => {
    const { gl, program } = link();
    const count = gl.getProgramParameter(program, GL.ACTIVE_UNIFORMS) as number;
    const listed = Array.from({ length: count }, (_, i) => gl.getActiveUniform(program, i));

    expect(listed).toEqual(
      expect.arrayContaining([
        { name: 'vp', size: 1 },
        { name: 'tires[0]', size: 6 },
        { name: 'grain', size: 1 },
      ])
    );
    for (const info of listed) {
      expect(gl.getUniformLocation(program, info!.name)).not.toBeNull();
    }
    expect(gl.getActiveUniform(program, count)).toBeNull();
  });
});
