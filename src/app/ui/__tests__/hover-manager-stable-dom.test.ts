/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive the private hover renderer directly. */
import { SensorMath } from '@app/app/sensors/sensor-math';
import { HoverManager } from '@app/app/ui/hover-manager';
import { getEl } from '@app/engine/utils/get-el';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/** Hovering must not insert or remove DOM nodes: every insertion re-runs the :has() invalidation walk. */
describe('HoverManager keeps a stable DOM', () => {
  let hoverManager: HoverManager;
  const nodes = () => [1, 2, 3].map((n) => getEl(`sat-hoverbox${n}`)!);
  const makeSat = (over: Record<string, unknown> = {}) => new Satellite({ ...defaultSat, id: 0, name: 'TESTSAT', sccNum: '25544', intlDes: '1998-067A', ...over });
  /** Counts every node added to or removed from the hover box. */
  const watchMutations = () => {
    const observer = new MutationObserver(() => {});

    observer.observe(getEl('sat-hoverbox')!, { childList: true, subtree: true });

    return observer;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.enableHoverOverlay = true;
    settingsManager.disableUI = false;
    settingsManager.isEPFL = false;
    settingsManager.isEciOnHover = false;
    settingsManager.isShowNextPass = false;
    settingsManager.isShowConfidenceLevels = false;
    hoverManager = new HoverManager();
    hoverManager.init();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates satellite text without changing child counts or inserting nodes', () => {
    hoverManager['satObj_'](makeSat());
    const counts = nodes().map((n) => n.childElementCount);
    const observer = watchMutations();

    hoverManager['satObj_'](makeSat({ name: 'OTHERSAT', sccNum: '12345' }));

    expect(observer.takeRecords()).toHaveLength(0);
    expect(nodes().map((n) => n.childElementCount)).toStrictEqual(counts);
    expect(getEl('sat-hoverbox1')!.textContent).toContain('OTHERSAT');
    expect(getEl('sat-hoverbox2')!.textContent).toBe('NORAD: 12345');
    observer.disconnect();
  });

  it('switches between satellite, missile, launch site and ECI lines with the same child counts', () => {
    settingsManager.isEciOnHover = true;
    hoverManager['satObj_'](makeSat());
    const counts = nodes().map((n) => n.childElementCount);
    const observer = watchMutations();

    hoverManager['missile_']({ name: 'SCUD', desc: 'Short range' } as never);
    expect(getEl('sat-hoverbox1')!.textContent).toBe('SCUDShort range');
    expect(getEl('sat-hoverbox3')!.textContent).toBe('');
    hoverManager['launchSite_']({ name: 'Cape', site: 'LC-39A', country: 'USA' } as never);
    expect(getEl('sat-hoverbox3')!.textContent).toBe('USA');
    hoverManager['updateSatObjMinimal_'](makeSat({ country: 'US' }));
    expect(getEl('sat-hoverbox3')!.querySelector('[data-hoverbox-flag]')).not.toBeNull();
    hoverManager['satObj_'](makeSat());

    expect(getEl('sat-hoverbox3')!.textContent).toContain('km');
    expect(observer.takeRecords()).toHaveLength(0);
    expect(nodes().map((n) => n.childElementCount)).toStrictEqual(counts);
    observer.disconnect();
  });

  it('shows the range after a line break only when there is a range', () => {
    hoverManager['controlFacility_']({ name: 'Radar', country: 'USA' } as never);
    const br = getEl('sat-hoverbox2')!.querySelector('br')!;

    expect(br.style.display).toBe('none');
    expect(getEl('sat-hoverbox2')!.textContent).toBe('USA');
  });

  it('hides the control-facility country line when there is no country and no range', () => {
    vi.spyOn(SensorMath, 'distanceString').mockReturnValue('');
    hoverManager['controlFacility_']({ name: 'Radar' } as never);
    const line2 = getEl('sat-hoverbox2')!;

    expect(line2.style.display).toBe('none');
    expect(line2.textContent).toBe('');
    expect(line2.textContent).not.toContain('undefined');
  });

  it('shows only the range, with no blank line above it, when the control facility has no country', () => {
    vi.spyOn(SensorMath, 'distanceString').mockReturnValue('<br />Range: 1234 km');
    hoverManager['controlFacility_']({ name: 'Radar' } as never);
    const line2 = getEl('sat-hoverbox2')!;

    expect(line2.style.display).not.toBe('none');
    expect(line2.querySelector('br')!.style.display).toBe('none');
    expect(line2.textContent).toBe('Range: 1234 km');
  });

  it('keeps the line break between country and range when both exist', () => {
    vi.spyOn(SensorMath, 'distanceString').mockReturnValue('<br />Range: 1234 km');
    hoverManager['controlFacility_']({ name: 'Radar', country: 'USA' } as never);
    const line2 = getEl('sat-hoverbox2')!;

    expect(line2.querySelector('br')!.style.display).toBe('');
    expect(line2.textContent).toBe('USARange: 1234 km');
  });

  it('rebuilds the fixed tree when something else replaced the lines', () => {
    hoverManager['satObj_'](makeSat());
    getEl('sat-hoverbox1')!.textContent = 'wiped';
    hoverManager['satObj_'](makeSat());

    expect(getEl('sat-hoverbox1')!.textContent).toContain('TESTSAT');
  });
});
