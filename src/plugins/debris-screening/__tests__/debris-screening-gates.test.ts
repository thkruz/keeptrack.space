import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { DebrisScreening } from '@app/plugins/debris-screening/debris-screening';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import type { Satellite } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Priv = {
  recordScreeningRun_: (
    primary: Satellite,
    start: number | null,
    end: number | null,
    rows: readonly unknown[],
    box?: { radial: number; intrack: number; crosstrack: number } | null
  ) => void;
  updateSccNumInMenu_: () => void;
};

const sat = (sccNum: string, id = 1) => ({ sccNum, id }) as unknown as Satellite;

describe('DebrisScreening.onBottomIconClick', () => {
  let plugin: DebrisScreening;
  let update: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new DebrisScreening();
    update = vi.fn();
    (plugin as unknown as Priv).updateSccNumInMenu_ = update;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing when no satellite is selected', () => {
    vi.spyOn(plugin, 'verifySatelliteSelected').mockReturnValue(false);
    plugin.isMenuButtonActive = true;

    plugin.onBottomIconClick();
    expect(update).not.toHaveBeenCalled();
  });

  it('refreshes the sccNum field when the menu is open', () => {
    vi.spyOn(plugin, 'verifySatelliteSelected').mockReturnValue(true);
    plugin.isMenuButtonActive = true;

    plugin.bottomIconCallback();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('leaves the field alone when the menu is closed', () => {
    vi.spyOn(plugin, 'verifySatelliteSelected').mockReturnValue(true);
    plugin.isMenuButtonActive = false;

    plugin.onBottomIconClick();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('DebrisScreening.recordScreeningRun_', () => {
  let plugin: DebrisScreening;
  let rec: Priv['recordScreeningRun_'];
  const box = { radial: 1, intrack: 2, crosstrack: 3 };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new DebrisScreening();
    rec = (plugin as unknown as Priv).recordScreeningRun_.bind(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('copies rows, keeps newest first and emits the achievement event', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');
    const rows = [{ secondaryId: 'x' }];

    rec(sat('25544', 7), 10, 20, rows, box);
    const runs = plugin.getRecentScreeningRuns();

    expect(runs).toHaveLength(1);
    expect(runs[0].primaryId).toBe('25544');
    expect(runs[0].rows[0]).toEqual(rows[0]);
    expect(runs[0].rows[0]).not.toBe(rows[0]);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, plugin.id, { satId: 7 });
  });

  it('states the screened window and the RIC box in the CSV provenance lines', () => {
    const lines = () => (plugin as unknown as { provenanceLines_: () => string[] }).provenanceLines_();

    expect(lines()).toEqual([]);
    rec(sat('25544'), Date.UTC(2026, 9, 22, 12), Date.UTC(2026, 9, 23, 12), [], box);

    expect(lines()).toEqual(['# Screening window (UTC): 2026-10-22 12:00:00 to 2026-10-23 12:00:00', '# RIC search box half-widths (km): radial 1, intrack 2, crosstrack 3']);
  });

  it('replaces a re-run of the same object, window and box', () => {
    rec(sat('1'), 10, 20, [{ n: 1 }], box);
    rec(sat('1'), 10, 20, [{ n: 2 }], { ...box });

    const runs = plugin.getRecentScreeningRuns();

    expect(runs).toHaveLength(1);
    expect(runs[0].rows).toEqual([{ n: 2 }]);
  });

  it('treats a run with no box as the same window as a boxed one', () => {
    rec(sat('1'), 10, 20, [{ n: 1 }], box);
    rec(sat('1'), 10, 20, [{ n: 2 }], null);
    rec(sat('1'), 10, 20, [{ n: 3 }]);

    expect(plugin.getRecentScreeningRuns()).toHaveLength(1);
  });

  it('keeps runs that differ in box, window or object', () => {
    rec(sat('1'), 10, 20, [], box);
    rec(sat('1'), 10, 20, [], { ...box, radial: 9 });
    rec(sat('1'), 11, 20, [], box);
    rec(sat('1'), 10, 21, [], box);
    rec(sat('2'), 10, 20, [], box);

    expect(plugin.getRecentScreeningRuns()).toHaveLength(5);
    expect(plugin.getRecentScreeningRuns()[0].primaryId).toBe('2');
  });

  it('evicts the oldest run past the cap', () => {
    for (let i = 0; i < DebrisScreening.MAX_RETAINED_RUNS + 2; i++) {
      rec(sat(String(100 + i)), i, i + 1, []);
    }
    const runs = plugin.getRecentScreeningRuns();

    expect(runs).toHaveLength(DebrisScreening.MAX_RETAINED_RUNS);
    expect(runs[0].primaryId).toBe(String(100 + DebrisScreening.MAX_RETAINED_RUNS + 1));
    expect(runs.map((r) => r.primaryId)).not.toContain('100');
  });
});
