import { errorManagerInstance } from '@app/engine/utils/errorManager';
import * as isThisNodeModule from '@app/engine/utils/isThisNode';
import { saveXlsx } from '@app/engine/utils/saveVariable';
import { vi } from 'vitest';

describe('saveXlsx failure handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const failWrite = async () => {
    const xlsx = await import('@e965/xlsx');

    vi.spyOn(xlsx, 'writeFile').mockImplementation(() => {
      throw new Error('disk full');
    });
  };

  it('reports the error to the error manager in a browser', async () => {
    await failWrite();
    vi.spyOn(isThisNodeModule, 'isThisNode').mockReturnValue(false);
    const error = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

    await saveXlsx([{ a: 1 }], 'broken');

    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][1]).toBe('saveVariable');
  });

  it('stays quiet under node', async () => {
    await failWrite();
    vi.spyOn(isThisNodeModule, 'isThisNode').mockReturnValue(true);
    const error = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

    await expect(saveXlsx([{ a: 1 }])).resolves.toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });
});
