import { TooltipsPlugin } from '@app/plugins/tooltips/tooltips';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// Private members are reached by bracket access so each branch is driven directly, with no listeners left by other tests.
type Internals = {
  activeTarget_: HTMLElement | null;
  shownFor_: HTMLElement | null;
  isVisible_: boolean;
  onDocumentMouseOut_: (e: MouseEvent) => void;
  onFocus_: (el: HTMLElement) => void;
};

describe('TooltipsPlugin helpers', () => {
  let plugin: TooltipsPlugin;
  let internals: Internals;
  let target: HTMLElement;
  let outside: HTMLElement;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new TooltipsPlugin();
    internals = plugin as unknown as Internals;
    document.body.innerHTML = '<div id="tooltip"></div><div id="target"><span id="inner"></span></div><div id="outside"></div>';
    target = document.getElementById('target') as HTMLElement;
    outside = document.getElementById('outside') as HTMLElement;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  describe('onDocumentMouseOut_', () => {
    const mouseOut = (from: EventTarget, to: EventTarget | null) => {
      const evt = new MouseEvent('mouseout', { relatedTarget: to as Element | null });

      Object.defineProperty(evt, 'target', { value: from });

      return evt;
    };

    const arm = () => {
      // The standard test setup replaces the global Node, so instanceof Node would reject jsdom's own nodes.
      vi.stubGlobal('Node', target.ownerDocument.defaultView?.Node);
      internals.activeTarget_ = target;
      internals.isVisible_ = true;
    };

    it('hides the bubble when the pointer leaves the target for somewhere else', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      arm();
      internals.onDocumentMouseOut_(mouseOut(target, outside));

      expect(hide).toHaveBeenCalledTimes(1);
      expect(internals.isVisible_).toBe(false);
    });

    it('does nothing without an active target', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      internals.isVisible_ = true;
      internals.onDocumentMouseOut_(mouseOut(target, outside));

      expect(hide).not.toHaveBeenCalled();
    });

    it('leaves a tap-shown bubble alone', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      arm();
      internals.shownFor_ = target;
      internals.onDocumentMouseOut_(mouseOut(target, outside));

      expect(hide).not.toHaveBeenCalled();
    });

    it('does nothing when the bubble is not visible', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      arm();
      internals.isVisible_ = false;
      internals.onDocumentMouseOut_(mouseOut(target, outside));

      expect(hide).not.toHaveBeenCalled();
    });

    it('keeps the bubble when the pointer moves to a child of the target', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      arm();
      internals.onDocumentMouseOut_(mouseOut(target, document.getElementById('inner')));

      expect(hide).not.toHaveBeenCalled();
      expect(internals.isVisible_).toBe(true);
    });

    it('keeps the bubble when the pointer moves onto the bubble itself', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      arm();
      internals.onDocumentMouseOut_(mouseOut(target, document.getElementById('tooltip')));

      expect(hide).not.toHaveBeenCalled();
    });

    it('ignores mouseout events from elements outside the target', () => {
      const hide = vi.spyOn(plugin, 'hideTooltip').mockImplementation(() => undefined);

      arm();
      internals.onDocumentMouseOut_(mouseOut(outside, null));

      expect(hide).not.toHaveBeenCalled();
      expect(internals.isVisible_).toBe(true);
    });
  });

  describe('onFocus_', () => {
    it('shows the bubble for a keyboard-focused target with text', () => {
      const show = vi.spyOn(plugin, 'showTooltip').mockImplementation(() => undefined);

      target.setAttribute('kt-tooltip', 'Hello');
      vi.spyOn(target, 'matches').mockReturnValue(true);
      internals.onFocus_(target);

      expect(show).toHaveBeenCalledWith(target, 'Hello');
      expect(internals.isVisible_).toBe(true);
    });

    it('stays hidden when the target has no tooltip text', () => {
      const show = vi.spyOn(plugin, 'showTooltip').mockImplementation(() => undefined);

      vi.spyOn(target, 'matches').mockReturnValue(true);
      internals.onFocus_(target);

      expect(show).not.toHaveBeenCalled();
      expect(internals.isVisible_).toBe(false);
    });

    it('stays hidden when focus did not come from the keyboard', () => {
      const show = vi.spyOn(plugin, 'showTooltip').mockImplementation(() => undefined);

      target.setAttribute('kt-tooltip', 'Hello');
      vi.spyOn(target, 'matches').mockReturnValue(false);
      internals.onFocus_(target);

      expect(show).not.toHaveBeenCalled();
    });
  });

  describe('placeBesideInfoBox_', () => {
    const place = TooltipsPlugin as unknown as {
      placeBesideInfoBox_: (ctx: unknown, pos: { left: number; top: number }) => void;
    };
    const rect = (left: number, right: number): DOMRect => ({ left, right, top: 0, bottom: 0, width: right - left, height: 0 }) as DOMRect;

    const run = (boxLeft: number, boxRight: number, viewportWidth: number) => {
      document.body.innerHTML = '<div id="sat-infobox"><span id="row"></span></div>';
      const row = document.getElementById('row') as HTMLElement;

      vi.spyOn(document.getElementById('sat-infobox') as HTMLElement, 'getBoundingClientRect').mockReturnValue(rect(boxLeft, boxRight));
      const pos = { left: 1, top: 2 };

      place.placeBesideInfoBox_(
        {
          targetEl: row,
          tooltipRect: { width: 100, height: 20 } as DOMRect,
          targetRect: { top: 300, height: 10 } as DOMRect,
          viewportWidth,
          viewportHeight: 1000,
        },
        pos
      );

      return pos;
    };

    it('opens to the left of the box when there is room', () => {
      const pos = run(500, 700, 1200);

      expect(pos.left).toBe(500 - 8 - 100);
      expect(pos.top).not.toBe(2);
    });

    it('opens to the right of the box when the left side is too narrow', () => {
      const pos = run(50, 200, 1200);

      expect(pos.left).toBe(208);
      expect(pos.top).not.toBe(2);
    });

    it('leaves the position alone when neither side has room', () => {
      expect(run(50, 1150, 1200)).toEqual({ left: 1, top: 2 });
    });

    it('leaves the position alone for a target outside the info box', () => {
      document.body.innerHTML = '<span id="row"></span>';
      const pos = { left: 1, top: 2 };

      place.placeBesideInfoBox_(
        {
          targetEl: document.getElementById('row'),
          tooltipRect: { width: 100, height: 20 },
          targetRect: { top: 300, height: 10 },
          viewportWidth: 1200,
          viewportHeight: 1000,
        },
        pos
      );

      expect(pos).toEqual({ left: 1, top: 2 });
    });
  });
});
