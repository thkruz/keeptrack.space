import { DotEditLog } from '@app/engine/rendering/dot-edits';

describe('DotEditLog', () => {
  it('keeps the last color of every changed dot', () => {
    const log = new DotEditLog();

    log.onColorChanged(3, [1, 0, 0, 1]);
    log.onColorChanged(3, new Float32Array([0, 1, 0, 1]));
    log.onColorChanged(5, [0, 0, 1, 1]);

    expect([...log.colors]).toEqual([
      [3, [0, 1, 0, 1]],
      [5, [0, 0, 1, 1]],
    ]);
    expect(log.editVersion).toBe(3);
  });

  it('copies the color, because callers reuse their arrays', () => {
    const log = new DotEditLog();
    const color = [1, 0, 0, 1];

    log.onColorChanged(1, color);
    color[0] = 0;

    expect(log.colors.get(1)).toEqual([1, 0, 0, 1]);
  });

  it('forgets single colors when all colors are replaced', () => {
    const log = new DotEditLog();

    log.onColorChanged(1, [1, 0, 0, 1]);
    log.onColorsReplaced();

    expect(log.colors.size).toBe(0);
    expect(log.colorVersion).toBe(1);
  });

  it('counts status changes', () => {
    const log = new DotEditLog();

    log.onStatusChanged();

    expect(log.statusVersion).toBe(1);
    expect(log.colorVersion).toBe(0);
  });
});
