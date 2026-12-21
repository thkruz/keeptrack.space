import { ServiceLocator } from '@app/engine/core/service-locator';
import { createOwnedLines } from '@keeptrack/plugin-api';
import { vi } from 'vitest';

describe('owned lines', () => {
  const makeManager = () => {
    const lines: object[] = [];

    return {
      lines,
      add: vi.fn((l: object) => lines.push(l)),
      removeLine: vi.fn((l: object) => lines.splice(lines.indexOf(l), 1)),
    };
  };

  it('clears only the lines its own create calls drew', () => {
    const lm = makeManager();

    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lm as never);
    const mine = createOwnedLines();
    const foreign = { id: 'sensor-fov' };

    lm.lines.push(foreign);
    mine.capture(() => lm.lines.push({ id: 'a' }));
    mine.capture(() => lm.lines.push({ id: 'b' }));
    expect(mine.count).toBe(2);
    expect(lm.lines).toHaveLength(3);
    mine.clear();
    expect(mine.count).toBe(0);
    expect(lm.lines).toEqual([foreign]);
  });

  it('records a line it adds and forgets a line that was removed elsewhere', () => {
    const lm = makeManager();

    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lm as never);
    const mine = createOwnedLines();
    const line = { id: 'x' };

    mine.add(line as never);
    expect(mine.count).toBe(1);
    lm.lines.splice(0, 1);
    expect(mine.count).toBe(0);
    mine.clear();
    expect(lm.removeLine).not.toHaveBeenCalled();
  });

  it('throws when the line manager is not ready', () => {
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(undefined as never);
    expect(() => createOwnedLines()).toThrow(/line manager/u);
  });
});
