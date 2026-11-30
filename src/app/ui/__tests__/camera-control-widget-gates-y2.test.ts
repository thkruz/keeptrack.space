import { CameraControlWidget } from '@app/app/ui/camera-control-widget';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const mockCtx = () => {
  const gradient = { addColorStop: vi.fn() };

  return {
    strokeStyle: '' as string,
    fillStyle: '' as unknown,
    lineWidth: 1,
    globalAlpha: 1,
    lineCap: '',
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    createRadialGradient: vi.fn(() => gradient),
    gradient,
  };
};

describe('CameraControlWidget draw helpers (gates y2)', () => {
  let widget: CameraControlWidget;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => widget as any;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.insertAdjacentHTML('beforeend', '<div id="canvas-holder"></div>');
    widget = CameraControlWidget.getInstance();
    widget.init();
  });

  describe('drawAxisLines_', () => {
    it('strokes only positive axes and blends depth opacity into the rgba color', () => {
      const ctx = mockCtx();
      const strokes: string[] = [];

      ctx.stroke.mockImplementation(() => strokes.push(ctx.strokeStyle));
      p().ctx_ = ctx;

      p().drawAxisLines_([
        { axisName: 'X', isPositive: true, screenX: 10, screenY: 20, depthOpacity: 0.5 },
        { axisName: 'Y', isPositive: false, screenX: 30, screenY: 40, depthOpacity: 1 },
      ]);

      expect(ctx.lineCap).toBe('round');
      expect(ctx.beginPath).toHaveBeenCalledTimes(1);
      expect(ctx.lineTo).toHaveBeenCalledWith(10, 20);
      expect(strokes).toEqual(['rgba(237, 56, 81, 0.5)']);
      expect(ctx.lineWidth).toBe(1.5);
    });

    it('falls back to the base color when it is not rgba', () => {
      const ctx = mockCtx();
      const strokes: string[] = [];

      ctx.stroke.mockImplementation(() => strokes.push(ctx.strokeStyle));
      p().ctx_ = ctx;
      p().axisLineColors_.Z = '#123456';

      p().drawAxisLines_([{ axisName: 'Z', isPositive: true, screenX: 1, screenY: 2, depthOpacity: 1 }]);

      expect(strokes).toEqual(['#123456']);
    });
  });

  describe('drawSphere_', () => {
    it('draws a gradient sphere without a ring when not hovered', () => {
      const ctx = mockCtx();

      p().ctx_ = ctx;
      p().drawSphere_(5, 6, 10, 'rgb(100, 100, 100)', 0.5, false);

      expect(ctx.globalAlpha).toBe(0.5);
      expect(ctx.arc).toHaveBeenCalledWith(5, 6, 10, 0, 2 * Math.PI);
      expect(ctx.gradient.addColorStop).toHaveBeenCalledTimes(3);
      expect(ctx.fill).toHaveBeenCalledTimes(1);
      expect(ctx.stroke).not.toHaveBeenCalled();
      expect(ctx.restore).toHaveBeenCalledTimes(1);
    });

    it('brightens and rings the sphere when hovered', () => {
      const ctx = mockCtx();

      p().ctx_ = ctx;
      p().drawSphere_(5, 6, 10, 'rgb(100, 100, 100)', 0.5, true);

      expect(ctx.globalAlpha).toBeCloseTo(0.7);
      expect(ctx.stroke).toHaveBeenCalledTimes(1);
      expect(ctx.strokeStyle).toBe('rgba(255, 255, 255, 0.6)');
    });

    it('caps hovered opacity at 1', () => {
      const ctx = mockCtx();

      p().ctx_ = ctx;
      p().drawSphere_(0, 0, 4, 'rgb(1, 2, 3)', 0.95, true);

      expect(ctx.globalAlpha).toBe(1);
    });
  });
});
