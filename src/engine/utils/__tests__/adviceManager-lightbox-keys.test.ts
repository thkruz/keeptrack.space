import { AdviceManager } from '@app/engine/utils/adviceManager';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Internals = {
  helpOuterDOM: HTMLElement;
  helpHeaderDOM: HTMLElement;
  helpTextDOM: HTMLElement;
  onLightboxKeyDown_: (event: KeyboardEvent) => void;
  closeLightbox_: (restoreFocus: boolean) => void;
};

describe('AdviceManager lightbox keyboard handling', () => {
  let mgr: AdviceManager;
  let internals: Internals;

  beforeEach(() => {
    document.body.innerHTML = '<div id="help-outer-container"><span id="help-header"></span><span id="help-text"></span></div>';
    mgr = new AdviceManager();
    internals = mgr as unknown as Internals;
    internals.helpOuterDOM = document.getElementById('help-outer-container')!;
    internals.helpHeaderDOM = document.getElementById('help-header')!;
    internals.helpTextDOM = document.getElementById('help-text')!;
  });

  afterEach(() => {
    mgr.closeAdvice();
    document.body.innerHTML = '';
  });

  it('closes the lightbox on Escape', () => {
    const close = vi.spyOn(internals, 'closeLightbox_').mockImplementation(() => undefined);
    const evt = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });

    internals.onLightboxKeyDown_(evt);
    expect(evt.defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('keeps focus on the lightbox when Tab is pressed', () => {
    const close = vi.spyOn(internals, 'closeLightbox_').mockImplementation(() => undefined);
    const evt = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });

    internals.onLightboxKeyDown_(evt);
    expect(evt.defaultPrevented).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });

  it('ignores other keys', () => {
    const evt = new KeyboardEvent('keydown', { key: 'a', cancelable: true });

    internals.onLightboxKeyDown_(evt);
    expect(evt.defaultPrevented).toBe(false);
  });
});
