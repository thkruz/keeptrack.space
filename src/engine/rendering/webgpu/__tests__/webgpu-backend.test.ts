import { hasGraphicsTrialFailed, resetGraphicsTrialsForTest, startGraphicsTrial } from '@app/engine/rendering/graphics-trial';
import { createWebGpuSession, isWebGpuWanted, RendererBackend, rememberWebGpuFailed } from '@app/engine/rendering/webgpu/webgpu-backend';
import { createFakeGpu, settle } from './fixtures/fake-gpu';

const FAILED_KEY = 'kt-webgpu-failed';

const setAddress = (query: string) => window.history.replaceState(null, '', `/${query}`);

afterEach(() => {
  setAddress('');
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('isWebGpuWanted', () => {
  /** What the address and the setting ask for together. */
  const CHOICES: [string, RendererBackend, RendererBackend][] = [
    ['', 'auto', 'auto'],
    ['', 'webgpu', 'webgpu'],
    ['', 'webgl2', 'webgl2'],
    ['?renderer=webgpu', 'auto', 'webgpu'],
    ['?renderer=webgpu', 'webgpu', 'webgpu'],
    ['?renderer=webgpu', 'webgl2', 'webgpu'],
    ['?renderer=webgl2', 'auto', 'webgl2'],
    ['?renderer=webgl2', 'webgpu', 'webgl2'],
    ['?renderer=webgl2', 'webgl2', 'webgl2'],
    ['?renderer=other', 'auto', 'auto'],
    ['?renderer=other', 'webgpu', 'webgpu'],
    ['?renderer=other', 'webgl2', 'webgl2'],
  ];
  const FLAGS = ['unset', 'set', 'unreadable'] as const;
  const cases = CHOICES.flatMap(([query, setting, choice]) =>
    FLAGS.flatMap((flag) =>
      [true, false].map((hasGpu) => ({
        query,
        setting,
        flag,
        hasGpu,
        // A failure earlier in the tab only stops `auto`; asking for WebGPU outright tries again.
        expected: hasGpu && (choice === 'webgpu' || (choice === 'auto' && flag !== 'set')),
      }))
    )
  );

  it.each(cases)('address "$query", setting $setting, flag $flag, navigator.gpu $hasGpu gives $expected', ({ query, setting, flag, hasGpu, expected }) => {
    setAddress(query);
    vi.stubGlobal('navigator', hasGpu ? { gpu: {} } : {});
    if (flag === 'set') {
      sessionStorage.setItem(FAILED_KEY, '1');
    } else if (flag === 'unreadable') {
      vi.stubGlobal('sessionStorage', {
        getItem: () => {
          throw new Error('SecurityError');
        },
        clear: () => undefined,
      });
    }

    expect(isWebGpuWanted(setting)).toBe(expected);
  });

  it('is false without a navigator', () => {
    vi.stubGlobal('navigator', undefined);

    expect(isWebGpuWanted('webgpu')).toBe(false);
  });

  it('remembers a failure, and does not throw when storage is blocked', () => {
    rememberWebGpuFailed();
    expect(sessionStorage.getItem(FAILED_KEY)).toBe('1');

    vi.stubGlobal('sessionStorage', {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      clear: () => undefined,
    });
    expect(() => rememberWebGpuFailed()).not.toThrow();
  });
});

describe('createWebGpuSession', () => {
  const replaceCanvas = vi.fn();

  beforeEach(() => {
    replaceCanvas.mockClear();
    resetGraphicsTrialsForTest();
  });

  const setup = (adapterChange: 'none' | 'missing' | 'fallback' = 'none', userAgent = 'Mozilla/5.0 (X11; Linux x86_64)', platform = 'Linux x86_64') => {
    const fake = createFakeGpu();
    const adapter = {
      info: { isFallbackAdapter: adapterChange === 'fallback' },
      features: new Set<string>(),
      limits: {},
      requestDevice: vi.fn(() => Promise.resolve(fake.device)),
    };
    const getContext = vi.fn(() => fake.context);
    const canvas = Object.assign(fake.canvas, { getContext }) as unknown as HTMLCanvasElement;

    const requestAdapter = vi.fn(() => Promise.resolve(adapterChange === 'missing' ? null : adapter));

    vi.stubGlobal('navigator', { userAgent, platform, gpu: { requestAdapter, getPreferredCanvasFormat: () => 'bgra8unorm' } });

    return { canvas, getContext, adapter, requestAdapter, ...fake, fakeCanvas: fake.canvas };
  };

  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', {}],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 7)', 'Win32', {}],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', { powerPreference: 'high-performance' }],
  ])('asks for the fast GPU except on a Windows host, where Chromium warns about it: %s on %s', async (userAgent, platform, options) => {
    const { canvas, requestAdapter } = setup(undefined, userAgent, platform);

    await createWebGpuSession(canvas, replaceCanvas);

    expect(requestAdapter).toHaveBeenCalledWith(options);
  });

  it('starts WebGPU on a hardware adapter', async () => {
    const { canvas, getContext, device, context } = setup();
    const buffer = vi.spyOn(device, 'createBuffer');
    const module = vi.spyOn(device, 'createShaderModule');
    const session = await createWebGpuSession(canvas, replaceCanvas);
    expect(session?.nativeGpu.device).toBe(device);
    expect(session?.nativeGpu.queue).toBe(device.queue);
    expect(session?.context).toBe(context);
    expect(buffer).not.toHaveBeenCalled();
    expect(module).not.toHaveBeenCalled();
    expect(getContext).toHaveBeenCalledWith('webgpu');
  });

  it.each(['missing', 'fallback'] as const)('returns null and leaves the canvas alone when the adapter is %s', async (change) => {
    const { canvas, getContext, adapter } = setup(change);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(createWebGpuSession(canvas, replaceCanvas)).resolves.toBeNull();
    expect(adapter.requestDevice).not.toHaveBeenCalled();
    expect(replaceCanvas).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(FAILED_KEY)).toBeNull();
    expect(getContext).not.toHaveBeenCalled();
    // Nothing went wrong in a browser without WebGPU.
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  describe('graphics that lose the device soon after the start (Pro #783)', () => {
    const start = async (info: { vendor: string; architecture: string }, setting?: RendererBackend) => {
      const made = setup();

      Object.assign(made.adapter.info, info);

      return { ...made, session: await createWebGpuSession(made.canvas, replaceCanvas, setting) };
    };
    const hd4000 = { vendor: 'intel', architecture: 'gen-7' };

    it('leaves the canvas to WebGL2 on Intel gen-7', async () => {
      const { session, adapter, getContext } = await start(hd4000);

      expect(session).toBeNull();
      expect(adapter.requestDevice).not.toHaveBeenCalled();
      expect(getContext).not.toHaveBeenCalled();
    });

    it.each([
      { vendor: 'intel', architecture: 'gen-9' },
      { vendor: 'nvidia', architecture: 'gen-7' },
    ])('starts WebGPU on $vendor $architecture', async (info) => {
      expect((await start(info)).session).not.toBeNull();
    });

    it('still starts WebGPU there when the setting or the address asks for it', async () => {
      expect((await start(hd4000, 'webgpu')).session).not.toBeNull();
      setAddress('?renderer=webgpu');
      expect((await start(hd4000)).session).not.toBeNull();
    });
  });

  it('destroys the device when the canvas gives no WebGPU context', async () => {
    const { canvas, getContext, device } = setup();

    getContext.mockReturnValue(null as unknown as GPUCanvasContext);

    await expect(createWebGpuSession(canvas, replaceCanvas)).resolves.toBeNull();
    expect(device.destroy).toHaveBeenCalled();
  });

  it.each(['unknown', 'destroyed'] as const)('remembers a device loss for reason %s', async (reason) => {
    const { canvas, lose } = setup();

    await createWebGpuSession(canvas, replaceCanvas);
    lose(reason);
    await settle();

    expect(sessionStorage.getItem(FAILED_KEY)).toBe('1');
  });

  it('keeps WebGPU when the loss is the work of an effect on trial', async () => {
    const { canvas, lose } = setup();

    await createWebGpuSession(canvas, replaceCanvas);
    startGraphicsTrial('heavy');
    lose('unknown');
    await settle();

    expect(sessionStorage.getItem(FAILED_KEY)).toBeNull();
    expect(hasGraphicsTrialFailed('heavy')).toBe(true);
  });

  it('does not take the end of the page for a failure', async () => {
    const { canvas, lose } = setup();

    await createWebGpuSession(canvas, replaceCanvas);
    window.dispatchEvent(new Event('pagehide'));
    lose('destroyed');
    await settle();
    window.dispatchEvent(new Event('pageshow'));

    expect(sessionStorage.getItem(FAILED_KEY)).toBeNull();
  });

  it('remembers a failure on the claimed canvas, frees the device and asks for another canvas', async () => {
    const { canvas, device } = setup();

    vi.spyOn(device, 'addEventListener').mockImplementation(() => {
      throw new Error('OperationError');
    });

    await expect(createWebGpuSession(canvas, replaceCanvas)).resolves.toBeNull();
    expect(device.destroy).toHaveBeenCalledOnce();
    expect(replaceCanvas).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(FAILED_KEY)).toBe('1');
  });
});
