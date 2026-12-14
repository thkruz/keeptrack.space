import { setAnalyticsSink, trackEvent } from '@app/engine/utils/analytics';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('analytics sink', () => {
  afterEach(() => setAnalyticsSink(null));

  it('drops events until a sink is installed', () => {
    expect(() => trackEvent('x')).not.toThrow();
  });

  it('forwards the event without params when none are given', () => {
    const sink = vi.fn();

    setAnalyticsSink(sink);
    trackEvent('ad_impression');

    expect(sink).toHaveBeenCalledWith('ad_impression');
  });

  it('forwards params when given', () => {
    const sink = vi.fn();

    setAnalyticsSink(sink);
    trackEvent('tour', { featureId: 'a' });

    expect(sink).toHaveBeenCalledWith('tour', { featureId: 'a' });
  });
});
