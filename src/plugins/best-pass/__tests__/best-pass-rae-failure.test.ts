import { SatMath } from '@app/app/analysis/sat-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { BestPassPlugin } from '@app/plugins/best-pass/best-pass';
import * as calculator from '@app/plugins/best-pass/best-pass-calculator';
import { type PassRae, trackRaeFailure } from '@app/plugins/best-pass/best-pass-calculator';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const NULL_RAE: PassRae = { az: null, el: null, rng: null };
const GOOD_RAE: PassRae = { az: 10, el: 20, rng: 1000 };

describe('trackRaeFailure', () => {
  it('reports no failure before any sample is taken', () => {
    const t = trackRaeFailure(() => NULL_RAE);

    expect(t.failed()).toBe(false);
  });

  it('reports failure when every sample has a null elevation', () => {
    const t = trackRaeFailure(() => NULL_RAE);

    t.getRae(new Date(0), {} as never, defaultSensor as never);
    t.getRae(new Date(1), {} as never, defaultSensor as never);
    expect(t.failed()).toBe(true);
  });

  it('does not report failure when any sample propagates', () => {
    let n = 0;
    const t = trackRaeFailure(() => (n++ === 0 ? NULL_RAE : GOOD_RAE));

    t.getRae(new Date(0), {} as never, defaultSensor as never);
    t.getRae(new Date(1), {} as never, defaultSensor as never);
    expect(t.failed()).toBe(false);
  });

  it('passes the wrapped return value through unchanged', () => {
    const t = trackRaeFailure(() => GOOD_RAE);

    expect(t.getRae(new Date(0), {} as never, defaultSensor as never)).toBe(GOOD_RAE);
  });
});

describe('BestPassPlugin sync search records a never-propagating object as failed', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new BestPassPlugin();
    websiteInit(plugin);
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds the id to lastFailedIds_ when getRae returns all-null look angles without throwing', () => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(defaultSat);
    vi.spyOn(SatMath, 'getRae').mockReturnValue(NULL_RAE as never);
    plugin.looksLength_ = 0.02;

    const passes = plugin.findBestPasses_('25544', defaultSensor);

    expect(passes).toStrictEqual([]);
    expect(plugin.lastFailedIds_).toEqual([defaultSat.sccNum]);
  });

  it('records the resolved sccNum as failed and keeps going when the satrec cannot be built', () => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(defaultSat);
    vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec').mockImplementation(() => {
      throw new Error('bad tle');
    });

    const passes = plugin.findBestPasses_('25544', defaultSensor);

    expect(passes).toStrictEqual([]);
    expect(plugin.lastFailedIds_).toEqual([defaultSat.sccNum]);
    expect(plugin.lastTruncatedIds_).toEqual([]);
  });

  it('keeps processing the next id after one id throws', () => {
    const second = Object.assign(Object.create(Object.getPrototypeOf(defaultSat)), defaultSat, { sccNum: '44713' });

    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockImplementation(((id: string) => (id === '25544' ? defaultSat : second)) as never);
    vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec').mockImplementation((sat) => {
      if (sat === defaultSat) {
        throw new Error('bad tle');
      }

      return {} as never;
    });
    const search = vi.spyOn(calculator, 'findPassesForSat').mockReturnValue({ passes: [], truncated: true });

    plugin.findBestPasses_('25544 44713', defaultSensor);

    expect(plugin.lastFailedIds_).toEqual([defaultSat.sccNum]);
    expect(search).toHaveBeenCalled();
    expect(plugin.lastTruncatedIds_).toEqual(['44713']);
  });

  it('skips a typed id the catalog cannot resolve without recording a failure', () => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(null as never);
    const search = vi.spyOn(calculator, 'findPassesForSat');

    expect(plugin.findBestPasses_('99999', defaultSensor)).toStrictEqual([]);
    expect(search).not.toHaveBeenCalled();
    expect(plugin.lastFailedIds_).toEqual([]);
  });

  it('records a satellite whose search hit the result cap as truncated', () => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(defaultSat);
    vi.spyOn(calculator, 'findPassesForSat').mockReturnValue({ passes: [], truncated: true });

    plugin.findBestPasses_('25544', defaultSensor);

    expect(plugin.lastTruncatedIds_).toEqual([defaultSat.sccNum]);
    expect(plugin.lastResultTruncated_).toBe(true);
  });

  it('leaves the truncation state clear when no search hit the cap', () => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Sat').mockReturnValue(defaultSat);
    vi.spyOn(calculator, 'findPassesForSat').mockReturnValue({ passes: [], truncated: false });

    plugin.findBestPasses_('25544', defaultSensor);

    expect(plugin.lastTruncatedIds_).toEqual([]);
    expect(plugin.lastResultTruncated_).toBe(false);
  });
});

describe('trackRaeFailure peak elevation', () => {
  it('tracks the highest sampled elevation per sensor and null when never sampled', () => {
    const els = [5, 42.5, 20];
    let n = 0;
    const other = { ...defaultSensor } as never;
    const t = trackRaeFailure(() => ({ az: 1, el: els[n++ % els.length], rng: 1000 }));

    for (let k = 0; k < 3; k++) {
      t.getRae(new Date(k), {} as never, defaultSensor as never);
    }
    expect(t.peakElDeg(defaultSensor as never)).toBeCloseTo(42.5, 6);
    expect(t.peakElDeg(other)).toBeNull();
  });
});
