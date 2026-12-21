import { afterEach, describe, expect, it, vi } from 'vitest';

const warn = vi.fn();

vi.mock('@app/engine/utils/errorManager', () => ({ errorManagerInstance: { warn, log: vi.fn(), debug: vi.fn(), error: vi.fn() } }));

describe('draggabilly-loader', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('draggabilly');
    warn.mockClear();
  });

  it('does not cache a rejected import, reports once, and retries on the next call', async () => {
    let failing = true;

    vi.resetModules();
    vi.doMock('draggabilly', () => {
      if (failing) {
        throw new Error('chunk load failed');
      }

      return { default: class FakeDragg {} };
    });

    const loader = await import('../draggabilly-loader');

    console.log('D');
    await expect(loader.loadDraggabilly()).rejects.toThrow();
    console.log('D');
    await expect(loader.loadDraggabilly()).rejects.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);

    const onError = vi.fn();
    const cb = vi.fn();

    loader.withDraggabilly(cb, onError);
    await loader.loadDraggabilly().catch(() => undefined);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(cb).not.toHaveBeenCalled();

    failing = false;
    const Ctor = await loader.loadDraggabilly();

    expect(typeof Ctor).toBe('function');
  });
});
