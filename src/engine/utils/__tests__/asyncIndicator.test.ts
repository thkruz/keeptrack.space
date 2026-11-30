import { hideAsyncIndicator, resetAsyncIndicatorForTests, showAsyncIndicator, withAsyncIndicator } from '@app/engine/utils/asyncIndicator';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const indicator = () => document.getElementById('async-indicator');

describe('asyncIndicator', () => {
  beforeEach(() => {
    resetAsyncIndicatorForTests();
  });

  afterEach(() => {
    resetAsyncIndicatorForTests();
  });

  it('stays active until the last paired hide', () => {
    showAsyncIndicator('one');
    showAsyncIndicator('two');
    expect(indicator()?.classList.contains('async-indicator--active')).toBe(true);
    expect(indicator()?.getAttribute('aria-label')).toBe('two');

    hideAsyncIndicator();
    expect(indicator()?.classList.contains('async-indicator--active')).toBe(true);
    hideAsyncIndicator();
    expect(indicator()?.classList.contains('async-indicator--active')).toBe(false);
  });

  it('ignores a hide without a show', () => {
    hideAsyncIndicator();
    expect(indicator()).toBeNull();
  });

  it('withAsyncIndicator hides after success and after a rejection', async () => {
    const pending = withAsyncIndicator(Promise.resolve(5));

    expect(indicator()?.classList.contains('async-indicator--active')).toBe(true);
    await expect(pending).resolves.toBe(5);
    expect(indicator()?.classList.contains('async-indicator--active')).toBe(false);

    await expect(withAsyncIndicator(Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(indicator()?.classList.contains('async-indicator--active')).toBe(false);
  });

  it('reset removes the element, zeroes the counter and a new show recreates the element', () => {
    showAsyncIndicator('x');
    showAsyncIndicator('x');
    const first = indicator();

    resetAsyncIndicatorForTests();
    expect(indicator()).toBeNull();

    showAsyncIndicator('y');
    expect(indicator()).not.toBe(first);
    hideAsyncIndicator();
    // The counter restarted at zero, so one hide is enough to deactivate.
    expect(indicator()?.classList.contains('async-indicator--active')).toBe(false);
  });
});
