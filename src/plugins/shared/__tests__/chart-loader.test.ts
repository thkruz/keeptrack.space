import type { PluginScope } from '@keeptrack/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { deferChart, getCharts } from '../chart-loader';

describe('first chart render', () => {
  it('coalesces pending draws, drops stale targets and loads GL only on the first 3D request', async () => {
    const root = document.createElement('section');
    const chart = root.appendChild(document.createElement('div'));
    const removed = root.appendChild(document.createElement('div'));
    const closed = root.appendChild(document.createElement('div'));
    const scope = { isDisposed: false } as PluginScope;
    const stale = vi.fn();
    const latest = vi.fn();

    document.body.appendChild(root);
    try {
      expect(deferChart(chart, scope, stale)).toBe(true);
      expect(deferChart(chart, scope, latest)).toBe(true);
      expect(deferChart(removed, scope, stale)).toBe(true);
      expect(deferChart(closed, { isDisposed: true } as PluginScope, stale)).toBe(true);
      removed.remove();
      expect(chart.getAttribute('aria-busy')).toBe('true');
      await vi.waitFor(() => expect(latest).toHaveBeenCalledTimes(1));
      expect(stale).not.toHaveBeenCalled();
      expect(getCharts().init).toBeDefined();
      expect(chart.hasAttribute('aria-busy')).toBe(false);
      expect(deferChart(chart, scope, latest)).toBe(false);
      expect(deferChart(chart, scope, latest, true)).toBe(true);
      await vi.waitFor(() => expect(latest).toHaveBeenCalledTimes(2));
      expect(deferChart(chart, scope, latest, true)).toBe(false);
    } finally {
      root.remove();
    }
  });
});
