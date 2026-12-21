import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraggableModal } from '../draggable-modal';
import { GroupedPicker } from '../grouped-picker';
import { ModalConfirm } from '../modal-confirm';
import { ModalInput } from '../modal-input';

vi.mock('draggabilly');

class BlurDialog extends DraggableModal {
  constructor() {
    super('blur-dialog', { title: 'Blur dialog' });
  }

  protected getModalContentHtml(): string {
    return '<input id="blur-dialog-input" /><button id="blur-dialog-action" type="button">Action</button>';
  }
}

const boxDisplay = (modal: object): string => (modal as { boxEl: HTMLElement }).boxEl.style.display;

describe('DraggableModal window blur', () => {
  let dialog: BlurDialog;

  beforeEach(() => {
    setupStandardEnvironment();
    dialog = new BlurDialog();
  });

  afterEach(() => {
    dialog.close();
    vi.restoreAllMocks();
  });

  it('forgets held keys on blur but keeps its listeners while the modal is visible', () => {
    dialog.open();
    document.getElementById('blur-dialog-input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    const pressed = (dialog as unknown as { pressedKeys_: Set<string> }).pressedKeys_;
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    expect(pressed.has('a')).toBe(true);
    window.dispatchEvent(new Event('blur'));

    expect(pressed.size).toBe(0);
    expect(removeSpy).not.toHaveBeenCalledWith('blur', expect.anything());
  });

  it('removes the keyup and blur listeners when blur arrives after the modal was closed with a key held', () => {
    dialog.open();
    document.getElementById('blur-dialog-input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    dialog.close();
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    expect(removeSpy).not.toHaveBeenCalledWith('blur', expect.anything());
    window.dispatchEvent(new Event('blur'));

    expect((dialog as unknown as { pressedKeys_: Set<string> }).pressedKeys_.size).toBe(0);
    expect(removeSpy).toHaveBeenCalledWith('keyup', expect.any(Function), true);
    expect(removeSpy).toHaveBeenCalledWith('blur', expect.any(Function));
  });
});

describe('ModalConfirm keydown handler', () => {
  let modal: ModalConfirm;

  beforeEach(() => {
    setupStandardEnvironment();
    (ModalConfirm as unknown as { instance_: ModalConfirm | null }).instance_ = null;
    modal = ModalConfirm.getInstance();
  });

  afterEach(() => {
    modal.close();
    vi.restoreAllMocks();
  });

  const press = (key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

    (modal as unknown as { handleKeyDown: (e: KeyboardEvent) => void }).handleKeyDown(event);

    return event;
  };

  it('consumes Escape and cancels while the confirm is visible', () => {
    const onConfirm = vi.fn();

    modal.open(onConfirm);
    const cancelSpy = vi.spyOn(modal as unknown as { handleCancel: () => void }, 'handleCancel');
    const event = press('Escape');

    expect(event.defaultPrevented).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ignores other keys', () => {
    modal.open(vi.fn());
    const cancelSpy = vi.spyOn(modal as unknown as { handleCancel: () => void }, 'handleCancel');
    const event = press('Enter');

    expect(event.defaultPrevented).toBe(false);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(boxDisplay(modal)).not.toBe('none');
  });

  it('ignores Escape once the confirm is hidden', () => {
    modal.open(vi.fn());
    modal.close();
    const cancelSpy = vi.spyOn(modal as unknown as { handleCancel: () => void }, 'handleCancel');
    const event = press('Escape');

    expect(event.defaultPrevented).toBe(false);
    expect(cancelSpy).not.toHaveBeenCalled();
  });
});

describe('ModalInput keydown handler', () => {
  let modal: ModalInput;

  beforeEach(() => {
    (ModalInput as unknown as { instance_: ModalInput | null }).instance_ = null;
    setupStandardEnvironment();
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    modal = ModalInput.getInstance();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const press = (key: string): void => {
    (modal as unknown as { handleKeyDown_: (e: KeyboardEvent) => void }).handleKeyDown_(new KeyboardEvent('keydown', { key }));
  };

  it('cancels on Escape while visible', () => {
    modal.prompt(vi.fn());
    const cancelSpy = vi.spyOn(modal as unknown as { handleCancel_: () => void }, 'handleCancel_');

    press('Escape');

    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('ignores other keys', () => {
    modal.prompt(vi.fn());
    const cancelSpy = vi.spyOn(modal as unknown as { handleCancel_: () => void }, 'handleCancel_');

    press('a');

    expect(cancelSpy).not.toHaveBeenCalled();
    expect(boxDisplay(modal)).not.toBe('none');
  });

  it('ignores Escape when the modal is hidden', () => {
    modal.prompt(vi.fn());
    modal.close();
    const cancelSpy = vi.spyOn(modal as unknown as { handleCancel_: () => void }, 'handleCancel_');

    press('Escape');

    expect(cancelSpy).not.toHaveBeenCalled();
  });
});

describe('GroupedPicker.readGroups_', () => {
  it('lists loose options first, then optgroups, skipping other children', () => {
    document.body.innerHTML = `<div><select id="rg">
      <option value="x">Loose - One</option>
      <optgroup><option value="a">Alpha</option></optgroup>
      <optgroup label="Named"><option value="b">Beta</option><option value="c">Gamma</option></optgroup>
      <hr></select></div>`;
    const select = document.getElementById('rg') as HTMLSelectElement;
    const picker = new GroupedPicker(select, { title: 'T', searchPlaceholder: 'S', noResultsText: 'N' });
    const groups = (picker as unknown as { readGroups_: () => { label: string; options: { value: string; text: string }[] }[] }).readGroups_();

    expect(groups.map((g) => g.label)).toEqual(['', '', 'Named']);
    expect(groups[0].options.map((o) => o.value)).toEqual(['x']);
    expect(groups[1].options.map((o) => o.value)).toEqual(['a']);
    expect(groups[2].options.map((o) => o.value)).toEqual(['b', 'c']);
  });

  it('returns only the optgroups when there are no loose options', () => {
    document.body.innerHTML = '<div><select id="rg2"><optgroup label="Only"><option value="q">Q</option></optgroup></select></div>';
    const select = document.getElementById('rg2') as HTMLSelectElement;
    const picker = new GroupedPicker(select, { title: 'T', searchPlaceholder: 'S', noResultsText: 'N' });
    const groups = (picker as unknown as { readGroups_: () => { label: string }[] }).readGroups_();

    expect(groups.map((g) => g.label)).toEqual(['Only']);
  });
});
