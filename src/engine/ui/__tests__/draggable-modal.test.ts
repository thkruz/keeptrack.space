import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeyboardInput } from '@app/engine/input/input-manager/keyboard-input';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { DraggableModal } from '../draggable-modal';
import { ModalConfirm } from '../modal-confirm';

vi.mock('draggabilly');

class InputDialog extends DraggableModal {
  constructor() {
    super('qa-input-dialog', { title: 'Input dialog' });
  }

  protected getModalContentHtml(): string {
    return '<input id="qa-dialog-input" /><button id="qa-dialog-action" type="button">Action</button>';
  }
}

describe('DraggableModal keyboard ownership', () => {
  let dialog: InputDialog;
  let confirm: ModalConfirm;
  let opener: HTMLButtonElement;

  beforeEach(() => {
    setupStandardEnvironment();
    (ModalConfirm as unknown as { instance_: ModalConfirm | null }).instance_ = null;
    confirm = ModalConfirm.getInstance();
    dialog = new InputDialog();
    opener = document.createElement('button');
    opener.id = 'createSat-basic-submit';
    document.body.append(opener);
    opener.focus();
    new KeyboardInput().init();
  });

  afterEach(() => {
    confirm.close();
    dialog.close();
    vi.restoreAllMocks();
  });

  it('includes the WebGL recovery action in the modal tab cycle', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const notice = document.createElement('div');
    const reload = document.createElement('button');
    const click = vi.fn();

    dialog.open();
    notice.className = 'kt-context-recovery';
    reload.addEventListener('click', click);
    notice.append(reload);
    document.body.append(notice);
    try {
      document.getElementById('qa-dialog-action')!.focus();
      await user.tab();
      expect(document.activeElement).toBe(reload);
      await user.keyboard('{Enter}');
      expect(click).toHaveBeenCalledOnce();
    } finally {
      notice.remove();
    }
  });

  it('initially focuses Cancel and real Tab stays in confirmation instead of its opener', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onConfirm = vi.fn();

    confirm.open(onConfirm);
    expect(document.activeElement?.id).toBe('cancel-action-btn');
    expect(document.getElementById('modal-confirm')?.getAttribute('role')).toBe('dialog');
    expect(document.getElementById('modal-confirm')?.getAttribute('aria-modal')).toBe('true');
    for (let count = 0; count < 8; count++) {
      // biome-ignore lint/performance/noAwaitInLoops: Sequential Tab presses reproduce focus traversal.
      await user.tab();
      expect(document.getElementById('modal-confirm')?.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(document.getElementById('modal-confirm')?.contains(document.activeElement)).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('activates focused confirmation with Enter once and restores the opener', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onConfirm = vi.fn();
    const underlyingClick = vi.fn();
    const leakedRelease = vi.fn();

    EventBus.getInstance().on(EventBusEvent.KeyUp, leakedRelease);
    opener.addEventListener('click', underlyingClick);
    confirm.open(onConfirm);
    document.getElementById('confirm-action-btn')!.focus();
    await user.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(underlyingClick).not.toHaveBeenCalled();
    expect(leakedRelease).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it('preserves input Enter handlers and contains app keydown and keyup shortcuts', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const leakedDown = vi.fn();
    const leakedUp = vi.fn();
    const entered = vi.fn();

    EventBus.getInstance().on(EventBusEvent.KeyDown, leakedDown);
    EventBus.getInstance().on(EventBusEvent.KeyUp, leakedUp);
    dialog.open();
    const input = document.getElementById('qa-dialog-input')!;

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        entered();
      }
    });
    input.focus();
    await user.keyboard('9{Enter}');
    expect(entered).toHaveBeenCalledOnce();
    expect(leakedDown).not.toHaveBeenCalled();
    expect(leakedUp).not.toHaveBeenCalled();
  });

  it('contains nested modal focus, closes only the top dialog, and restores its parent input', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    dialog.open();
    const input = document.getElementById('qa-dialog-input')!;

    input.focus();
    confirm.open(vi.fn());
    await user.tab();
    expect(document.getElementById('modal-confirm')?.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(document.getElementById('modal-confirm-container')?.style.display).toBe('none');
    expect(document.getElementById('qa-input-dialog-container')?.style.display).not.toBe('none');
    expect(document.activeElement).toBe(input);
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(opener);
  });

  it('redirects programmatic outside focus and stops outside-target shortcuts', () => {
    const leaked = vi.fn();

    confirm.open(vi.fn());
    opener.focus();
    expect(document.getElementById('modal-confirm')?.contains(document.activeElement)).toBe(true);
    window.addEventListener('keydown', leaked);
    opener.dispatchEvent(new KeyboardEvent('keydown', { key: '9', bubbles: true, cancelable: true }));
    expect(leaked).not.toHaveBeenCalled();
    window.removeEventListener('keydown', leaked);
  });

  it('yields keyboard and focus to the command palette while it is open', () => {
    const palette = document.createElement('div');
    const paletteInput = document.createElement('input');
    const reachedApp = vi.fn();

    palette.id = 'command-palette-overlay';
    palette.style.display = 'flex';
    palette.append(paletteInput);
    document.body.append(palette);

    dialog.open();
    document.addEventListener('keydown', reachedApp);
    paletteInput.focus();
    expect(document.activeElement).toBe(paletteInput);

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

    paletteInput.dispatchEvent(enter);
    // The modal must not swallow the key: it reaches the palette's ancestors
    // (a trapped event is stopped in the capture phase).
    expect(reachedApp).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(paletteInput);

    document.removeEventListener('keydown', reachedApp);
    palette.remove();
  });

  it('keeps its focus trap when the command palette exists but is hidden', () => {
    const palette = document.createElement('div');
    const paletteInput = document.createElement('input');
    const reachedApp = vi.fn();

    palette.id = 'command-palette-overlay';
    palette.style.display = 'none';
    palette.append(paletteInput);
    document.body.append(palette);

    dialog.open();
    document.addEventListener('keydown', reachedApp);
    opener.focus();

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

    paletteInput.dispatchEvent(enter);
    expect(reachedApp).not.toHaveBeenCalled();
    expect(document.getElementById('qa-input-dialog')?.contains(document.activeElement)).toBe(true);

    document.removeEventListener('keydown', reachedApp);
    palette.remove();
  });
});

describe('DraggableModal viewport resize', () => {
  it('clamps an open modal back inside the viewport on window resize and stops after close', () => {
    setupStandardEnvironment();
    const dialog = new InputDialog();

    dialog.open();
    const el = document.getElementById('qa-input-dialog') as HTMLElement;

    Object.defineProperty(el, 'offsetWidth', { configurable: true, value: 300 });
    Object.defineProperty(el, 'offsetHeight', { configurable: true, value: 200 });
    el.style.left = '700px';
    el.style.top = '900px';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    window.dispatchEvent(new Event('resize'));
    expect(el.style.left).toBe('300px');
    expect(el.style.top).toBe('600px');

    dialog.close();
    el.style.left = '700px';
    window.dispatchEvent(new Event('resize'));
    expect(el.style.left).toBe('700px');
    Reflect.deleteProperty(window, 'innerWidth');
    Reflect.deleteProperty(window, 'innerHeight');
  });
});

describe('DraggableModal open', () => {
  it('runs the callback once the modal is shown and sized, and reopening reuses the markup', () => {
    setupStandardEnvironment();
    const dialog = new InputDialog();
    const seen: string[] = [];

    dialog.open(() => {
      seen.push(document.getElementById('qa-input-dialog-container')?.style.display ?? 'missing');
      seen.push(document.getElementById('qa-input-dialog')?.style.width ?? 'missing');
    });
    expect(seen).toEqual(['block', '300px']);
    dialog.close();
    dialog.open();
    expect(document.querySelectorAll('#qa-input-dialog-container')).toHaveLength(1);
    expect(document.getElementById('qa-input-dialog-container')?.style.display).toBe('block');
    dialog.close();
  });
});
