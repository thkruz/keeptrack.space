import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import * as loading from '@app/engine/utils/showLoading';
import { DebrisScreening } from '@app/plugins/debris-screening/debris-screening';
import { lastBurnMs, screeningStart } from '@app/plugins/debris-screening/screening-burn';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { provideCapabilityForTest } from '@keeptrack/plugin-api/testing';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { CatalogScreener, Satellite, ScreeningResult } from 'ootk';
import { vi } from 'vitest';

const HOUR = 3600_000;
const CLOCK = Date.UTC(2026, 9, 22, 0);
const BURN = CLOCK + 3 * HOUR;

/** A Maneuver plugin whose chains are the burn times given per object. */
const provideBurns = (chains: Record<string, number[]>): (() => void) => {
  // A capability counts only while its owner is a loaded plugin.
  PluginRegistry.addPlugin({ id: 'ManeuverPlugin' } as never);

  return provideCapabilityForTest('ManeuverPlugin', 'burnHistory', {
    getBurnChain: (scc: string) => (chains[scc] ? { records: chains[scc].map((epochMs) => ({ epochMs })) } : null),
  });
};

describe('screening window of a burned copy', () => {
  let dispose: (() => void) | null = null;

  afterEach(() => {
    dispose?.();
    dispose = null;
    PluginRegistry.unregisterAllPlugins();
  });

  it('starts at the burn when the clock is before it', () => {
    dispose = provideBurns({ '90000': [BURN] });

    expect(screeningStart('90000', CLOCK)).toEqual({ startTimeMs: BURN, requestedStartTimeMs: CLOCK });
  });

  it('uses the last burn of a chain, in any record order', () => {
    dispose = provideBurns({ '90000': [BURN, BURN + HOUR, BURN - HOUR] });

    expect(lastBurnMs('90000')).toBe(BURN + HOUR);
    expect(screeningStart('90000', CLOCK).startTimeMs).toBe(BURN + HOUR);
  });

  it('keeps the clock when it is after the burn', () => {
    dispose = provideBurns({ '90000': [BURN] });

    expect(screeningStart('90000', BURN + 1)).toEqual({ startTimeMs: BURN + 1 });
  });

  it('keeps the clock for an object without burns', () => {
    dispose = provideBurns({ '90000': [BURN] });

    expect(screeningStart('25544', CLOCK)).toEqual({ startTimeMs: CLOCK });
  });

  it('keeps the clock without the Maneuver plugin', () => {
    expect(screeningStart('90000', CLOCK)).toEqual({ startTimeMs: CLOCK });
  });
});

describe('DebrisScreening: screening burned copies', () => {
  let plugin: DebrisScreening;
  let dispose: (() => void) | null = null;
  const sat = (id: number, sccNum: string) => new Satellite({ ...defaultSat, id, sccNum, name: `OBJ ${sccNum}` });
  const parent = sat(0, '39084');
  const copy = sat(1, '90000');
  const otherCopy = sat(2, '90001');
  const objects = [parent, copy, otherCopy];

  /** A screener result against `secondaryId` at `tcaMs`, inside the box. */
  const result = (secondaryId: string, tcaMs: number) =>
    ({
      secondaryId,
      event: {
        tca: { toDateTime: () => new Date(tcaMs) },
        missDistance: 1,
        radialDistance: 0.1,
        intrackDistance: 0.1,
        crosstrackDistance: 0.1,
        relativeVelocity: 1,
        probabilityOfCollision: 1e-6,
        riskScore: 0.1,
      },
    }) as unknown as ScreeningResult;

  /** Like the real screener: per object, only the first (closest) of `results` inside the searched window. */
  const screen = (scc: string, results: ScreeningResult[] = []) => {
    const screener = vi.spyOn(CatalogScreener, 'screenOneToMany').mockImplementation((_primary, secondaries, options) =>
      secondaries.flatMap((secondary) => {
        const found = results.find((r) => {
          const tcaMs = r.event.tca.toDateTime().getTime();

          return r.secondaryId === secondary.name && tcaMs >= options.startTime.toDateTime().getTime() && tcaMs <= options.endTime.toDateTime().getTime();
        });

        return found ? [found] : [];
      })
    );

    screener.mockClear();
    // Building the plugin replaces the object list, so set it again.
    ServiceLocator.getCatalogManager().objectCache = objects as never;

    (getEl('ds-scc') as HTMLInputElement).value = scc;
    (getEl('ds-time') as HTMLSelectElement).innerHTML = '<option value="24" selected>24</option>';
    ['u', 'v', 'w'].forEach((axis) => {
      (getEl(`ds-${axis}`) as HTMLSelectElement).innerHTML = '<option value="25" selected>25</option>';
    });
    plugin.onFormSubmit();

    const options = screener.mock.calls[0][2];

    return { startMs: options.startTime.toDateTime().getTime(), endMs: options.endTime.toDateTime().getTime() };
  };
  const csvComments = () => (plugin as unknown as { provenanceLines_: () => string[] }).provenanceLines_();
  const note = () => getEl('ds-burn-start-note')!;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    const catalogManager = ServiceLocator.getCatalogManager();

    catalogManager.objectCache = objects as never;
    vi.spyOn(catalogManager, 'sccNum2Id').mockImplementation(((scc: string) => objects.find((o) => o.sccNum === scc)?.id ?? null) as never);
    vi.spyOn(catalogManager, 'getObject').mockImplementation(((id: number) => objects[id] ?? null) as never);
    vi.spyOn(loading, 'showLoading').mockImplementation(((callback: () => void) => callback()) as never);
    plugin = new DebrisScreening();
    websiteInit(plugin);
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(CLOCK);
    dispose = provideBurns({ '90000': [BURN], '90001': [BURN + HOUR] });
  });

  afterEach(() => {
    dispose?.();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('screens a copy from its burn for the same length and says so on screen and in the CSV', () => {
    expect(screen('90000')).toEqual({ startMs: BURN, endMs: BURN + 24 * HOUR });
    expect(note().textContent).toContain('2026-10-22 03:00:00 UTC');
    expect(note().style.display).toBe('');
    expect(csvComments()).toContain('# Window start moved from the clock to the last burn (UTC): 2026-10-22 03:00:00');
    expect(plugin.getRecentScreeningRuns()[0]).toMatchObject({ startTimeMs: BURN, requestedStartTimeMs: CLOCK });
  });

  it('screens a catalog object from the clock and shows no note', () => {
    screen('90000');

    expect(screen('39084')).toEqual({ startMs: CLOCK, endMs: CLOCK + 24 * HOUR });
    expect(note().style.display).toBe('none');
    expect(csvComments().some((line) => line.includes('burn'))).toBe(false);
  });

  it('finds the approach of a secondary copy after its burn when a closer one comes before it', () => {
    screen('39084', [result('90001', BURN), result('90001', BURN + 2 * HOUR), result('90000', CLOCK + HOUR)]);

    expect(plugin.getRecentScreeningRuns()[0].rows.map((row) => [row.secondaryId, row.tcaMs])).toEqual([['90001', BURN + 2 * HOUR]]);
  });
});
