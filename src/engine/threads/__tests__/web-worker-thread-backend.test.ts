// biome-ignore-all lint/style/noExcessiveClassesPerFile: inline test doubles

import { settingsManager } from '@app/engine/core/engine-settings';
import { WebWorkerThreadManager, WORKER_CACHE_BUST_KEY } from '@app/engine/threads/web-worker-thread';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

class TestThread extends WebWorkerThreadManager {
  readonly WEB_WORKER_CODE = 'js/test-worker.js';
}

class MockWorker {
  static last: MockWorker;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor(public url: string) {
    MockWorker.last = this;
  }
}

describe('WebWorkerThreadManager.init browser path', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
    vi.stubGlobal('Worker', MockWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.removeItem(WORKER_CACHE_BUST_KEY);
  });

  describe('sendSgp4WasmBackendConfig_', () => {
    it('posts nothing for the default sgp4 backend', () => {
      settingsManager.propagatorBackend = 'sgp4';
      new TestThread([]).init();

      expect(MockWorker.last.postMessage).not.toHaveBeenCalled();
    });

    it('posts the standard wasm glue and binary urls for sgp4-wasm', () => {
      settingsManager.propagatorBackend = 'sgp4-wasm';
      settingsManager.installDirectory = '/app/';
      new TestThread([]).init();

      const msg = MockWorker.last.postMessage.mock.calls[0][0];

      expect(msg.backend).toBe('sgp4-wasm');
      expect(msg.glueUrl).toBe('/app/wasm/sgp4prop/Sgp4Prop.js');
      expect(msg.wasmUrl).toBe('/app/wasm/sgp4prop/Sgp4Prop.wasm');
    });

    it('posts the xp build urls for sgp4-xp-wasm', () => {
      settingsManager.propagatorBackend = 'sgp4-xp-wasm';
      settingsManager.installDirectory = '/app/';
      new TestThread([]).init();

      const msg = MockWorker.last.postMessage.mock.calls[0][0];

      expect(msg.backend).toBe('sgp4-xp-wasm');
      expect(msg.glueUrl).toBe('/app/wasm/sgp4prop/Sgp4Prop.xp.js');
      expect(msg.wasmUrl).toBe('/app/wasm/sgp4prop/Sgp4Prop.xp.wasm');
    });
  });

  describe('worker onerror', () => {
    const report = () => vi.spyOn(errorManagerInstance, 'reportEvent').mockImplementation(() => undefined);

    it('flags an event with no error, message or filename as opaque', () => {
      const spy = report();

      new TestThread([]).init();
      MockWorker.last.onerror!({ error: null, message: '  ', filename: '', lineno: 0, colno: 0 });

      expect(spy.mock.calls[0][0]).toMatchObject({ isOpaqueEvent: true, funcName: 'Worker[js/test-worker.js]' });
    });

    it.each([
      ['an error object', { error: new Error('x'), message: '', filename: '' }],
      ['a message', { error: null, message: 'bad', filename: '' }],
      ['a filename', { error: null, message: '', filename: 'w.js' }],
    ])('does not flag an event with %s as opaque', (_label, ev) => {
      const spy = report();

      new TestThread([]).init();
      MockWorker.last.onerror!({ ...ev, lineno: 1, colno: 1 });

      expect(spy.mock.calls[0][0]).toMatchObject({ isOpaqueEvent: false });
    });
  });

  describe('worker url cache busting', () => {
    it('appends the session cache-bust token when one is stored', () => {
      sessionStorage.setItem(WORKER_CACHE_BUST_KEY, 'tok en');
      new TestThread([]).init();

      expect(MockWorker.last.url).toMatch(/&cb=tok%20en$/u);
    });

    it('falls back to the version token when sessionStorage throws', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('locked down');
      });
      new TestThread([]).init();

      expect(MockWorker.last.url).toMatch(/^\.\/js\/test-worker\.js\?v=[^&]+$/u);
    });
  });
});
