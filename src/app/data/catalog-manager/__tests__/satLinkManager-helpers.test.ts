import { SatConstellationString, SatLinkManager } from '@app/app/data/catalog-manager/satLinkManager';
import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { vi } from 'vitest';

// Helpers split out of onCruncher_ and showLinks. Private members are reached through casts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Mgr = SatLinkManager as any;
const sat = (x: number, y: number, z: number) => ({ position: { x, y, z } });
const catalogWith = (over: object) => {
  vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(over as never);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const make = () => new SatLinkManager() as any;

describe('SatLinkManager helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registerLinkUser_ files a user under every constellation it links to', () => {
    const m = make();

    m.registerLinkUser_({ linkAehf: true, linkWgs: true, linkIridium: true, linkGalileo: true, linkStarlink: true }, 'Radar');
    m.registerLinkUser_({}, 'Nothing');

    expect(m.aehfUsers).toEqual(['Radar']);
    expect(m.wgsUsers).toEqual(['Radar']);
    expect(m.galileoUsers).toEqual(['Radar']);
    expect(m.starlinkUsers).toEqual(['Radar']);
    expect(m.iridiumUsers).toEqual(['Radar']);
  });

  it('onCruncher_ registers control sites by id and sensors by name', () => {
    const m = make();

    vi.spyOn(m, 'idToSatnum_').mockImplementation(() => undefined);
    catalogWith({ staticSet: [{ name: 'Sensor A', linkAehf: true }, { name: 'Sensor B' }] });

    m.onCruncher_([{ id: 7, linkStarlink: true }]);

    expect(m.starlinkUsers).toEqual([7]);
    expect(m.aehfUsers).toEqual(['Sensor A']);
  });

  it('onCruncher_ files linkIridium-only control sites and sensors under Iridium, not WGS', () => {
    const m = make();

    vi.spyOn(m, 'idToSatnum_').mockImplementation(() => undefined);
    catalogWith({ staticSet: [{ name: 'Sensor A', linkIridium: true }] });

    m.onCruncher_([{ id: 7, linkIridium: true }]);

    expect(m.iridiumUsers).toEqual([7, 'Sensor A']);
    expect(m.wgsUsers).toEqual([]);
  });

  it('onCruncher_ registers nothing and does not throw for a null control site list and a null staticSet', () => {
    const m = make();
    const idToSatnum = vi.spyOn(m, 'idToSatnum_').mockImplementation(() => undefined);

    catalogWith({ staticSet: null });

    expect(() => m.onCruncher_(null)).not.toThrow();
    expect(idToSatnum).toHaveBeenCalledTimes(1);
    expect([...m.aehfUsers, ...m.wgsUsers, ...m.galileoUsers, ...m.starlinkUsers]).toEqual([]);
  });

  it('onCruncher_ treats an undefined control site list and undefined staticSet as empty', () => {
    const m = make();

    vi.spyOn(m, 'idToSatnum_').mockImplementation(() => undefined);
    catalogWith({});

    m.onCruncher_(undefined);

    expect(m.aehfUsers).toEqual([]);
    expect(m.starlinkUsers).toEqual([]);
  });

  it('onCruncher_ survives a failure while loading control sites', () => {
    const m = make();

    vi.spyOn(m, 'idToSatnum_').mockImplementation(() => {
      throw new Error('boom');
    });
    const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

    catalogWith({ staticSet: [] });
    m.onCruncher_([]);
    expect(info).toHaveBeenCalledWith('controlSiteManager unable to load!');
  });

  it('getLinkConfig_ returns the thresholds per group and null for an unknown group', () => {
    const m = make();

    m.dscs = [1];
    m.wgs = [2];
    m.sbirs = [3];
    m.dsp = [4];
    expect(m.getLinkConfig_(SatConstellationString.Dscs)).toMatchObject({ satlist: [1, 2], minTheta: 10 });
    expect(m.getLinkConfig_(SatConstellationString.Wgs)).toMatchObject({ satlist: [2, 1], minTheta: 10 });
    expect(m.getLinkConfig_(SatConstellationString.Sbirs)).toMatchObject({ satlist: [3, 4] });
    expect(m.getLinkConfig_(SatConstellationString.Iridium)).toMatchObject({ minTheta: 66 });
    expect(m.getLinkConfig_(SatConstellationString.Starlink)).toMatchObject({ minTheta: 66 });
    expect(m.getLinkConfig_(SatConstellationString.Galileo)).toMatchObject({ minTheta: 20 });
    expect(m.getLinkConfig_(SatConstellationString.Aehf)).toMatchObject({ minTheta: 10 });
    expect(m.getLinkConfig_('nope' as never)).toBeNull();
  });

  it('showLinks clears the lines and returns for an unknown group', () => {
    const lm = { clear: vi.fn(), createObjToObj: vi.fn() };

    new SatLinkManager().showLinks(lm as never, 'nope' as never, {} as never);
    expect(lm.clear).toHaveBeenCalledTimes(1);
    expect(lm.createObjToObj).not.toHaveBeenCalled();
  });

  it('showLinks swallows a failure while linking pairs for a Both group', () => {
    const m = make();
    const pairs = vi.spyOn(Mgr, 'linkSatellitePairs_').mockImplementation(() => {
      throw new Error('boom');
    });
    const users = vi.spyOn(Mgr, 'linkUsersToBestSat_').mockImplementation(() => undefined);

    expect(() => m.showLinks({ clear: vi.fn() }, SatConstellationString.Iridium, {})).not.toThrow();
    expect(pairs).toHaveBeenCalledTimes(1);
    expect(users).not.toHaveBeenCalled();
  });

  it('showLinks reports a failure while linking users for a Users group', () => {
    const m = make();
    const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

    vi.spyOn(Mgr, 'linkUsersToBestSat_').mockImplementation(() => {
      throw new Error('boom');
    });
    m.showLinks({ clear: vi.fn() }, SatConstellationString.Starlink, {});
    expect(info).toHaveBeenCalled();
  });

  it('showLinks runs the pair links and then the user links for a Both group', () => {
    const m = make();
    const pairs = vi.spyOn(Mgr, 'linkSatellitePairs_').mockImplementation(() => undefined);
    const users = vi.spyOn(Mgr, 'linkUsersToBestSat_').mockImplementation(() => undefined);

    m.showLinks({ clear: vi.fn() }, SatConstellationString.Sbirs, {});
    expect(pairs).toHaveBeenCalledTimes(1);
    expect(users).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), [], 5, true);
  });

  it('isAtOrigin_ is true only when all coordinates are zero', () => {
    expect(Mgr.isAtOrigin_(sat(0, 0, 0))).toBe(true);
    expect(Mgr.isAtOrigin_(sat(0, 1, 0))).toBe(false);
  });

  it('pairTheta_ measures the angle at sat1 in degrees', () => {
    expect(Mgr.pairTheta_(sat(7000, 0, 0), sat(6000, 0, 0))).toBeCloseTo(0, 6);
    expect(Mgr.pairTheta_(sat(7000, 0, 0), sat(7000, 7000, 0))).toBeCloseTo(90, 6);
  });

  it('linkSatellitePairs_ draws only for pairs that are known, off the origin and wide enough', () => {
    const lm = { createObjToObj: vi.fn() };
    const sats: Record<number, ReturnType<typeof sat> | null> = { 1: sat(7000, 0, 0), 2: sat(7000, 7000, 0), 3: null, 4: sat(0, 0, 0) };

    catalogWith({ getSat: (id: number) => sats[id] });

    Mgr.linkSatellitePairs_(lm, [1, 2, 3, 4], 30);
    expect(lm.createObjToObj.mock.calls.map((c: unknown[]) => [c[0], c[1]])).toEqual([
      [sats[1], sats[2]],
      [sats[2], sats[1]],
    ]);
    lm.createObjToObj.mockClear();
    Mgr.linkSatellitePairs_(lm, [1, 2], 179);
    expect(lm.createObjToObj).not.toHaveBeenCalled();
  });

  it('findBestSat_ returns the nearest satellite above the mask, or nothing when none is visible', () => {
    const near = { id: 'near' };
    const far = { id: 'far' };
    const low = { id: 'low' };
    const byId: Record<number, object> = { 1: far, 2: near, 3: low };
    const tearr: Record<string, { el?: number; rng?: number }> = { far: { el: 30, rng: 900 }, near: { el: 30, rng: 500 }, low: { el: 1, rng: 100 } };

    vi.spyOn(SensorMath, 'getTearr').mockImplementation(((s: { id: string }) => tearr[s.id]) as never);
    const cm = { getObject: (id: number) => byId[id] };
    const tm = { simulationTimeObj: new Date() };

    expect(Mgr.findBestSat_(cm, tm, [1, 2, 3], {}, 5)).toBe(near);
    expect(Mgr.findBestSat_(cm, tm, [3], {}, 5)).toBeNull();
  });

  it('linkUsersToBestSat_ skips unknown users and, optionally, users with no visible satellite', () => {
    const lm = { createSensorToSat: vi.fn() };
    const best = { id: 'best' };

    catalogWith({ getSensorFromSensorName: (n: string) => (n === 'ghost' ? -1 : 1), getObject: (id: number) => (id === 1 ? { name: 'user' } : null) });
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ getSensor: () => 'sensor' } as never);
    const find = vi.spyOn(Mgr, 'findBestSat_').mockReturnValueOnce(best).mockReturnValueOnce(null).mockReturnValueOnce(null);

    Mgr.linkUsersToBestSat_(lm, {}, [1], ['ghost', 'a'], 5, true);
    expect(lm.createSensorToSat).toHaveBeenCalledWith('sensor', best, [0, 1.0, 0.6, 1.0]);
    expect(find).toHaveBeenCalledTimes(1);

    lm.createSensorToSat.mockClear();
    Mgr.linkUsersToBestSat_(lm, {}, [1], ['a'], 5, true);
    expect(lm.createSensorToSat).not.toHaveBeenCalled();
    Mgr.linkUsersToBestSat_(lm, {}, [1], ['a'], 5, false);
    expect(lm.createSensorToSat).toHaveBeenCalledWith('sensor', null, [0, 1.0, 0.6, 1.0]);
  });
});
