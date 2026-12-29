import { DotsManager } from '@app/engine/rendering/dots-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';

/*
 * getPickBox maps canvas CSS coordinates (y from the top) to a picking-buffer pixel (y from
 * the bottom, GL convention). Every producer (dots scissor, picking earth) and every reader
 * (sync and async hover pick) goes through it, so these corners pin the mapping.
 */
describe('DotsManager.getPickBox', () => {
  let dots: DotsManager;

  const makeGl = (width: number, height: number, canvas?: { clientWidth: number; clientHeight: number }) =>
    ({ drawingBufferWidth: width, drawingBufferHeight: height, canvas }) as never;

  beforeEach(() => {
    setupStandardEnvironment();
    dots = new DotsManager();
  });

  it('remeasures a replacement canvas with the same backing dimensions', () => {
    const first = makeGl(800, 600, { clientWidth: 800, clientHeight: 600 });
    const next = makeGl(800, 600, { clientWidth: 400, clientHeight: 300 });
    expect(dots.getPickBox(first, 10, 10).cx).toBe(10);
    expect(dots.getPickBox(next, 10, 10).cx).toBe(20);
  });

  it('puts the top-left corner (0,0) on the top GL row, inside the box', () => {
    const box = dots.getPickBox(makeGl(1280, 720), 0, 0);

    expect(box).toStrictEqual({ x0: 0, y0: 705, size: 15, cx: 0, cy: 719 });
  });

  it('keeps every point of the top CSS row on GL row height - 1', () => {
    for (const y of [0, 0.25, 0.5, 0.99]) {
      const box = dots.getPickBox(makeGl(1280, 720), 640, y);

      expect(box.cy).toBe(719);
      expect(box.cy).toBeGreaterThanOrEqual(box.y0);
      expect(box.cy).toBeLessThan(box.y0 + box.size);
    }
  });

  it('puts the bottom CSS row on GL row 0', () => {
    const box = dots.getPickBox(makeGl(1280, 720), 640, 719.5);

    expect(box.cy).toBe(0);
    expect(box.y0).toBe(0);
  });

  it('keeps the right column inside the buffer for integer and fractional clientX', () => {
    expect(dots.getPickBox(makeGl(1280, 720), 1279, 300).cx).toBe(1279);
    const box = dots.getPickBox(makeGl(1280, 720), 1279.6, 300);

    expect(box.cx).toBe(1279);
    expect(box.x0).toBe(1265);
  });

  it('floors fractional coordinates to the pixel the cursor is in', () => {
    const box = dots.getPickBox(makeGl(1280, 720), 100.7, 200.7);

    expect(box.cx).toBe(100);
    // CSS row 200 from the top is GL row 720 - 1 - 200
    expect(box.cy).toBe(519);
    expect(box.x0).toBe(93);
    expect(box.y0).toBe(512);
  });

  it('clamps a cursor a hair outside the canvas into the buffer', () => {
    const box = dots.getPickBox(makeGl(1280, 720), -0.5, 720.2);

    expect(box.cx).toBe(0);
    expect(box.cy).toBe(0);
    const far = dots.getPickBox(makeGl(1280, 720), 1300, -3);

    expect(far.cx).toBe(1279);
    expect(far.cy).toBe(719);
  });

  it('scales CSS pixels to drawing-buffer pixels when the buffer is larger than the CSS size', () => {
    // canvasPixelRatio 2: a 640 x 360 CSS canvas backed by a 1280 x 720 buffer
    const gl = makeGl(1280, 720, { clientWidth: 640, clientHeight: 360 });

    expect(dots.getPickBox(gl, 100.4, 50.4)).toMatchObject({ cx: 200, cy: 719 - 100 });
    expect(dots.getPickBox(gl, 0, 0)).toMatchObject({ cx: 0, cy: 719 });
    expect(dots.getPickBox(gl, 639.9, 359.9)).toMatchObject({ cx: 1279, cy: 0 });
  });

  it('measures the scale again when the drawing buffer changes size', () => {
    const canvas = { clientWidth: 640, clientHeight: 360 };

    expect(dots.getPickBox(makeGl(1280, 720, canvas), 100, 100).cx).toBe(200);
    // Same CSS size, buffer back to 1:1
    expect(dots.getPickBox(makeGl(640, 360, canvas), 100, 100).cx).toBe(100);
  });

  it('shrinks the box to a buffer smaller than it and keeps the cursor inside', () => {
    const box = dots.getPickBox(makeGl(8, 4), 7.9, 0);

    expect(box).toStrictEqual({ x0: 4, y0: 0, size: 4, cx: 7, cy: 3 });
  });
});
