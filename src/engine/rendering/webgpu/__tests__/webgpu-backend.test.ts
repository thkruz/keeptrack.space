import { hasGraphicsTrialFailed, resetGraphicsTrialsForTest, startGraphicsTrial } from '@app/engine/rendering/graphics-trial';
import { createWebGpuContext, isWebGpuWanted, RendererBackend, rememberWebGpuFailed } from '@app/engine/rendering/webgpu/webgpu-backend';
import { createFakeGpu, settle, stubGpuConstants } from './fixtures/fake-gpu';

const FAILED_KEY = 'kt-webgpu-failed';

/** A data URL stands in for the install directory: the trailing comment swallows the wasm folder appended to it. */
const COMPILER_DIRECTORY = 'data:text/javascript,export default async () => {};//';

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

describe('createWebGpuContext', () => {
  const replaceCanvas = vi.fn();

  beforeEach(() => {
    replaceCanvas.mockClear();
    resetGraphicsTrialsForTest();
  });

  const setup = (adapterChange: 'none' | 'missing' | 'fallback' = 'none', userAgent = 'Mozilla/5.0 (X11; Linux x86_64)', platform = 'Linux x86_64') => {
    stubGpuConstants();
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

    await createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas);

    expect(requestAdapter).toHaveBeenCalledWith(options);
  });

  // Without this the null results below could come from the compiler failing to load.
  it('starts WebGPU on a hardware adapter', async () => {
    const { canvas, getContext } = setup();

    const gl = await createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas);

    expect(gl).toHaveProperty('isWebGpu', true);
    expect(getContext).toHaveBeenCalledWith('webgpu');
  });

  it.each(['missing', 'fallback'] as const)('returns null and leaves the canvas alone when the adapter is %s', async (change) => {
    const { canvas, getContext, adapter } = setup(change);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas)).resolves.toBeNull();
    expect(adapter.requestDevice).not.toHaveBeenCalled();
    expect(replaceCanvas).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(FAILED_KEY)).toBeNull();
    expect(getContext).not.toHaveBeenCalled();
    // Nothing went wrong in a browser without WebGPU.
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('returns null and leaves the canvas alone when the compiler does not load', async () => {
    const { canvas, getContext, device } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(createWebGpuContext(canvas, 'data:text/javascript,throw new Error("no wasm");//', replaceCanvas)).resolves.toBeNull();
    expect(device.destroy).toHaveBeenCalledOnce();
    expect(getContext).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('destroys the device when the canvas gives no WebGPU context', async () => {
    const { canvas, getContext, device } = setup();

    getContext.mockReturnValue(null as unknown as GPUCanvasContext);

    await expect(createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas)).resolves.toBeNull();
    expect(device.destroy).toHaveBeenCalled();
  });

  it.each(['unknown', 'destroyed'] as const)('remembers a device loss for reason %s', async (reason) => {
    const { canvas, lose } = setup();

    await createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas);
    lose(reason);
    await settle();

    expect(sessionStorage.getItem(FAILED_KEY)).toBe('1');
  });

  it('keeps WebGPU when the loss is the work of an effect on trial', async () => {
    const { canvas, lose } = setup();

    await createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas);
    startGraphicsTrial('heavy');
    lose('unknown');
    await settle();

    expect(sessionStorage.getItem(FAILED_KEY)).toBeNull();
    expect(hasGraphicsTrialFailed('heavy')).toBe(true);
  });

  it('does not take the end of the page for a failure', async () => {
    const { canvas, lose } = setup();

    await createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas);
    window.dispatchEvent(new Event('pagehide'));
    lose('destroyed');
    await settle();
    window.dispatchEvent(new Event('pageshow'));

    expect(sessionStorage.getItem(FAILED_KEY)).toBeNull();
  });

  it('remembers a failure on the claimed canvas, frees the device and asks for another canvas', async () => {
    const { canvas, context, device } = setup();

    vi.spyOn(context, 'configure').mockImplementation(() => {
      throw new Error('OperationError');
    });

    await expect(createWebGpuContext(canvas, COMPILER_DIRECTORY, replaceCanvas)).resolves.toBeNull();
    expect(device.destroy).toHaveBeenCalledOnce();
    expect(replaceCanvas).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(FAILED_KEY)).toBe('1');
  });
});
