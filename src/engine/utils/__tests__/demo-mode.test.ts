import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DemoManager } from '@app/engine/utils/demo-mode';
import { vi } from 'vitest';

const obj = (id: number, over: { isSat?: boolean; active?: boolean; hidden?: boolean } = {}) => ({
  id,
  active: over.active ?? true,
  hidden: over.hidden ?? false,
  isSatellite: () => over.isSat ?? true,
});

describe('DemoManager.update', () => {
  const setHoverId = vi.fn();
  const setSelectOrbit = vi.fn();
  let now = 1_000_000;

  const run = (objectCache: object[]) => {
    const off = (sat: { hidden: boolean }) => sat.hidden;

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ objectCache } as never);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({
      isOperationalPayloadOff: off,
      isNonOperationalPayloadOff: () => false,
      isRocketBodyOff: () => false,
      isDebrisOff: () => false,
      isInViewOff: () => false,
    } as never);
    // Step past the update interval
    now += 10_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    DemoManager.getInstance().update();
  };

  beforeEach(() => {
    settingsManager.isDemoModeOn = true;
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: () => true } as never);
    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId } as never);
    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ setSelectOrbit } as never);
  });

  afterEach(() => {
    settingsManager.isDemoModeOn = false;
    vi.restoreAllMocks();
    setHoverId.mockReset();
    setSelectOrbit.mockReset();
  });

  it('returns without picking when every satellite is filtered out', () => {
    run([obj(0, { hidden: true }), obj(1, { hidden: true }), obj(2, { isSat: false })]);

    expect(setHoverId).not.toHaveBeenCalled();
    expect(setSelectOrbit).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty catalog', []],
    ['no active satellites', [obj(0, { active: false })]],
  ])('returns without throwing for %s', (_name, objectCache) => {
    expect(() => run(objectCache)).not.toThrow();
    expect(setHoverId).not.toHaveBeenCalled();
  });

  it('picks the only satellite that passes the filters, on every tick', () => {
    const cache = [obj(0, { hidden: true }), obj(1, { active: false }), obj(2), obj(3, { isSat: false })];

    run(cache);
    run(cache);

    expect(setHoverId.mock.calls).toEqual([[2], [2]]);
    expect(setSelectOrbit.mock.calls).toEqual([[2], [2]]);
  });
});
