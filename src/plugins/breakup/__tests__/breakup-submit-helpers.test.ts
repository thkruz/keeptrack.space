import { CatalogManager } from '@app/app/data/catalog-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Breakup } from '@app/plugins/breakup/breakup';
import type { BreakupRunResult } from '@app/plugins/breakup/breakup-runner';
import { ANALYST_START_ID } from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const result = (over: Partial<BreakupRunResult>): BreakupRunResult => ({ createdIds: [1], reenteredCount: 0, failedCount: 0, error: null, ...over });

describe('Breakup submit helpers', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('reportRunFailure_', () => {
    it('warns with the requested count and stops when no slots are free', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(Breakup['reportRunFailure_'](result({ createdIds: [], error: 'noFreeSlots' }), 25)).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('25');
    });

    it('warns with the analyst range and stops on an invalid slot range', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(Breakup['reportRunFailure_'](result({ createdIds: [], error: 'invalidSlotRange' }), 5)).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain(String(ANALYST_START_ID));
    });

    it('stops with a generic warning when nothing was created', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(Breakup['reportRunFailure_'](result({ createdIds: [], error: 'noFragmentsCreated' }), 5)).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('returns false without warning when fragments were created', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(Breakup['reportRunFailure_'](result({}), 5)).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('toastDroppedFragments_', () => {
    const toastSpy = () => {
      const toast = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);

      return toast;
    };

    it('toasts nothing when no fragment was dropped', () => {
      const toast = toastSpy();

      Breakup['toastDroppedFragments_'](result({}));
      expect(toast).not.toHaveBeenCalled();
    });

    it('toasts the reentered count only', () => {
      const toast = toastSpy();

      Breakup['toastDroppedFragments_'](result({ reenteredCount: 7 }));
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0]).toContain('7');
    });

    it('toasts the failed count only', () => {
      const toast = toastSpy();

      Breakup['toastDroppedFragments_'](result({ failedCount: 3 }));
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0]).toContain('3');
    });

    it('toasts both when both kinds were dropped', () => {
      const toast = toastSpy();

      Breakup['toastDroppedFragments_'](result({ reenteredCount: 2, failedCount: 4 }));
      expect(toast).toHaveBeenCalledTimes(2);
    });
  });
});
