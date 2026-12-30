import { bindFreshEngineSettings } from '@test/environment/bind-engine-settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Ctor = new (el: HTMLElement, opts?: unknown) => unknown;
const pending: Array<(c: Ctor) => void> = [];
const created: HTMLElement[] = [];
const options: unknown[] = [];

class FakeCtor {
  on = vi.fn();
  constructor(el: HTMLElement, opts?: unknown) {
    created.push(el);
    options.push(opts);
  }
}

type Rebuildable = { boxEl: HTMLElement | null; draggie: unknown; open: () => void };

const rebuild = (box: Rebuildable) => {
  box.boxEl?.remove();
  box.boxEl = null;
  box.draggie = null;
  box.open();
};

describe('draggable rebuild during draggabilly load', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.doMock('../draggabilly-loader', () => ({
      withDraggabilly: (cb: (c: Ctor) => void) => {
        pending.push(cb);
      },
    }));
    setupStandardEnvironment();
    await bindFreshEngineSettings();
    pending.length = 0;
    created.length = 0;
    options.length = 0;
  });

  it('box: binds the visible (rebuilt) element, not the stale one', async () => {
    const { DraggableBox } = await import('../draggable-box');

    class TestBox extends DraggableBox {
      protected getBoxContentHtml(): string {
        return '<div>content</div>';
      }
    }
    const box = new TestBox('rebuild-box');

    box.open();
    const first = document.getElementById('rebuild-box');

    rebuild(box as unknown as Rebuildable);
    const second = document.getElementById('rebuild-box');

    expect(second).not.toBe(first);
    pending.forEach((cb) => cb(FakeCtor as unknown as Ctor));
    expect(created).toHaveLength(1);
    expect(created[0]).toBe(second);
    expect(created[0].isConnected).toBe(true);
  });

  it('modal: binds the visible (rebuilt) element, not the stale one', async () => {
    const { DraggableModal } = await import('../draggable-modal');

    class TestModal extends DraggableModal {
      protected getModalContentHtml(): string {
        return '<div>content</div>';
      }
    }
    const modal = new TestModal('rebuild-modal', { title: 'T' });

    modal.open();
    const first = document.getElementById('rebuild-modal');

    rebuild(modal as unknown as Rebuildable);
    const second = document.getElementById('rebuild-modal');

    expect(second).not.toBe(first);
    pending.forEach((cb) => cb(FakeCtor as unknown as Ctor));
    expect(created).toHaveLength(1);
    expect(created[0]).toBe(second);
  });

  const openModal = async (id: string) => {
    const { DraggableModal } = await import('../draggable-modal');

    class TestModal extends DraggableModal {
      protected getModalContentHtml(): string {
        return '<a href="#">link</a>';
      }
    }
    const modal = new TestModal(id, { title: 'T' });

    modal.open();
    pending.forEach((cb) => cb(FakeCtor as unknown as Ctor));
  };

  it('modal: is dragged by its title bar, so links in the content still take a tap', async () => {
    await openModal('title-bar-modal');
    expect(created).toHaveLength(1);
    expect(options[0]).toEqual(expect.objectContaining({ handle: '.draggable-box__title-bar' }));
  });

  it('modal: stays put on a phone', async () => {
    const before = settingsManager.isMobileModeEnabled;

    settingsManager.isMobileModeEnabled = true;
    try {
      await openModal('phone-modal');
      expect(created).toHaveLength(0);
    } finally {
      settingsManager.isMobileModeEnabled = before;
    }
  });

  it('modal: opens at the top of the screen when it is taller than the screen', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(window.innerHeight + 200);

    try {
      await openModal('tall-modal');
      expect(document.getElementById('tall-modal')!.style.top).toBe('0px');
    } finally {
      height.mockRestore();
    }
  });
});
