import { TooltipsPlugin } from '@app/plugins/tooltips/tooltips';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Internals = {
  activeTarget_: HTMLElement | null;
  shownFor_: HTMLElement | null;
  lastInputWasKeyboard_: boolean;
  isTargetStillActive_: () => boolean;
};

describe('TooltipsPlugin.isTargetStillActive_', () => {
  let i: Internals;
  let el: HTMLElement;
  let rect: { width: number; height: number };
  let matches: Record<string, boolean>;

  beforeEach(() => {
    setupStandardEnvironment();
    i = new TooltipsPlugin() as unknown as Internals;
    el = document.createElement('button');
    document.body.appendChild(el);
    rect = { width: 10, height: 10 };
    matches = { ':hover': false, ':focus-visible': false };
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => rect as DOMRect);
    vi.spyOn(el, 'matches').mockImplementation((sel: string) => matches[sel] ?? false);
    i.activeTarget_ = el;
  });

  afterEach(() => {
    el.remove();
    vi.restoreAllMocks();
  });

  it('is false with no target', () => {
    i.activeTarget_ = null;

    expect(i.isTargetStillActive_()).toBe(false);
  });

  it('is false once the target is detached', () => {
    el.remove();

    expect(i.isTargetStillActive_()).toBe(false);
  });

  it('is false for an element that is not rendered', () => {
    rect = { width: 0, height: 0 };

    expect(i.isTargetStillActive_()).toBe(false);
  });

  it('stays true while the shown target is rendered, even without hover', () => {
    i.shownFor_ = el;

    expect(i.isTargetStillActive_()).toBe(true);
  });

  it('is true under the pointer', () => {
    matches[':hover'] = true;

    expect(i.isTargetStillActive_()).toBe(true);
  });

  it('counts keyboard focus only after keyboard input', () => {
    matches[':focus-visible'] = true;
    i.lastInputWasKeyboard_ = false;
    expect(i.isTargetStillActive_()).toBe(false);

    i.lastInputWasKeyboard_ = true;
    expect(i.isTargetStillActive_()).toBe(true);
  });

  it('is false with neither hover nor keyboard focus', () => {
    i.lastInputWasKeyboard_ = true;

    expect(i.isTargetStillActive_()).toBe(false);
  });
});
