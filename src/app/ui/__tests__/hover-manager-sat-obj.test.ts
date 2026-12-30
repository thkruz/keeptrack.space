/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive the private hover renderer directly. */
import { SensorMath } from '@app/app/sensors/sensor-math';
import { HoverManager } from '@app/app/ui/hover-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setMeasuredPositionErrors } from '@app/engine/data/satellite-position-error';
import { getEl } from '@app/engine/utils/get-el';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('HoverManager.satObj_ branches', () => {
  let hoverManager: HoverManager;

  const node = (n: 1 | 2 | 3) => getEl(`sat-hoverbox${n}`)!;
  const makeSat = (over: Record<string, unknown> = {}) => new Satellite({ ...defaultSat, id: 0, name: 'TESTSAT', sccNum: '25544', intlDes: '1998-067A', ...over });
  /** TLE line 1 with the confidence digit (column 65) set. */
  const withConfidence = (digit: string) => {
    const tle1 = '1 25544U 98067A   21001.00000000  .00001000  00000-0  10000-4 0  999';

    return `${tle1.slice(0, 64).padEnd(64, ' ')}${digit}`;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.enableHoverOverlay = true;
    settingsManager.disableUI = false;
    settingsManager.isEPFL = false;
    settingsManager.isEciOnHover = false;
    settingsManager.isShowNextPass = false;
    settingsManager.isShowConfidenceLevels = false;
    settingsManager.dataSources.externalTLEsOnly = false;
    hoverManager = new HoverManager();
    hoverManager.init();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing when the hover overlay is disabled', () => {
    settingsManager.enableHoverOverlay = false;
    node(1).textContent = 'untouched';
    hoverManager['satObj_'](makeSat());

    expect(node(1).textContent).toBe('untouched');
  });

  it.each([
    ['disableUI', 'disableUI'],
    ['isEPFL', 'isEPFL'],
  ])('uses the minimal card when %s is set', (_label, flag) => {
    (settingsManager as unknown as Record<string, unknown>)[flag] = true;
    const spy = vi.spyOn(hoverManager as never, 'updateSatObjMinimal_');
    const sat = makeSat();

    hoverManager['satObj_'](sat);

    expect(spy).toHaveBeenCalledWith(sat);
    expect(node(1).textContent).toBe('TESTSAT');
  });

  it('shows the name, NORAD number and no confidence text by default', () => {
    hoverManager['satObj_'](makeSat());

    expect(node(1).textContent).toContain('TESTSAT');
    expect(node(1).querySelector('span[style]')!.textContent!.trim()).toBe('');
    expect(node(2).textContent).toBe('NORAD: 25544');
  });

  it.each([
    [0.4, '9', 'green', '(~0.4 km)'],
    [0.4, '5', 'orange', '(~0.4 km)'],
    [4, '9', 'orange', '(~4 km)'],
    [44, '9', 'red', '(~44 km)'],
  ])('shows a position error of %s km from a source with score %s in %s', (rss, digit, color, text) => {
    settingsManager.isShowConfidenceLevels = true;
    setMeasuredPositionErrors(() => ({ rss, intervalDays: 1 }));
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(Date.UTC(2021, 0, 2));
    hoverManager['satObj_'](Object.assign(makeSat(), { tle1: withConfidence(digit) }));
    setMeasuredPositionErrors(null);

    const span = node(1).querySelector('span[style]') as HTMLElement;

    expect(span.style.color).toBe(color);
    expect(span.textContent!.trim()).toBe(text);
  });

  it('shows the external label in gray for external-only TLEs', () => {
    settingsManager.isShowConfidenceLevels = true;
    settingsManager.dataSources.externalTLEsOnly = true;
    hoverManager['satObj_'](Object.assign(makeSat(), { tle1: withConfidence('9') }));

    const span = node(1).querySelector('span[style]') as HTMLElement;

    expect(span.style.color).toBe('gray');
    expect(span.textContent!.trim()).toMatch(/^\(.+\)$/u);
    expect(span.textContent!.trim()).not.toContain('km');
  });

  it('puts the country flag class on the flag span', () => {
    hoverManager['satObj_'](makeSat({ country: 'US' }));

    expect(getEl('hoverbox-fi')!.classList.value).toMatch(/^fi /u);
  });

  it('shows the launch year on line 2 when there is no NORAD number', () => {
    hoverManager['satObj_'](makeSat({ sccNum: '' }));

    expect(node(2).textContent).toBe(HoverManager['getLaunchYear'](makeSat()));
    expect(node(2).textContent).toContain('1998');
  });

  it('shows the next pass on line 3 when a sensor is selected and next-pass display is on', () => {
    settingsManager.isShowNextPass = true;
    vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
    vi.spyOn(SensorMath, 'nextpass').mockReturnValue('Next Pass: soon');
    hoverManager['satObj_'](makeSat());

    expect(node(3).textContent).toBe('Next Pass: soon');
  });

  it('prefers ECI position and velocity over the launch year when ECI-on-hover is on', () => {
    settingsManager.isEciOnHover = true;
    vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
    const sat = makeSat();

    Object.assign(sat, { position: { x: 1.234, y: 2.345, z: 3.456 }, velocity: { x: 0.111, y: 0.222, z: 0.333 } });
    hoverManager['satObj_'](sat);

    expect(node(3).textContent).toContain('X: 1.23 km');
    expect(node(3).textContent).toContain('0.33 km/s');
  });

  it('falls through to ECI when next-pass is on but no sensor is selected', () => {
    settingsManager.isShowNextPass = true;
    settingsManager.isEciOnHover = true;
    vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
    const nextpass = vi.spyOn(SensorMath, 'nextpass');
    const sat = makeSat();

    Object.assign(sat, { position: { x: 1, y: 2, z: 3 }, velocity: { x: 4, y: 5, z: 6 } });
    hoverManager['satObj_'](sat);

    expect(nextpass).not.toHaveBeenCalled();
    expect(node(3).textContent).toContain('Y: 2.00 km');
  });

  it('shows the launch year on line 3 for a catalogued satellite by default', () => {
    hoverManager['satObj_'](makeSat());

    expect(node(3).textContent).toBe(HoverManager['getLaunchYear'](makeSat()));
  });

  it('hides line 3 when there is no NORAD number', () => {
    hoverManager['satObj_'](makeSat({ sccNum: '' }));

    expect(node(3).textContent).toBe('');
    expect(node(3).style.display).toBe('none');
  });
});

describe('HoverManager.updateSatObjMinimal_ branches', () => {
  let hoverManager: HoverManager;

  const node = (n: 1 | 2 | 3) => getEl(`sat-hoverbox${n}`)!;
  const makeSat = (over: Record<string, unknown> = {}) =>
    Object.assign(new Satellite({ ...defaultSat, id: 0, name: 'MINISAT', sccNum: '12345', ...over }), { intlDes: '2005-001A' });

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.isEPFL = false;
    hoverManager = new HoverManager();
    hoverManager.init();
  });

  it('shows the NORAD number on line 2 outside EPFL mode', () => {
    hoverManager['updateSatObjMinimal_'](makeSat());

    expect(node(1).textContent).toBe('MINISAT');
    expect(node(2).textContent).toBe('12345');
  });

  it('shows the launch year on line 2 in EPFL mode', () => {
    settingsManager.isEPFL = true;
    hoverManager['updateSatObjMinimal_'](makeSat());

    expect(node(2).textContent).toBe(HoverManager['getLaunchYear'](makeSat()));
    expect(node(2).textContent).toContain('2005');
  });

  it('shows the extracted country and flag, escaping the text', () => {
    hoverManager['updateSatObjMinimal_'](makeSat({ country: 'US' }));

    expect(node(3).querySelector('[data-hoverbox-flag]')).not.toBeNull();
    expect(node(3).textContent!.trim()).not.toBe('');
    expect(node(3).querySelector('[data-hoverbox-flag]')!.classList.value).toMatch(/^fi /u);
  });

  it('falls back to the unknown label when the country cannot be extracted', () => {
    hoverManager['updateSatObjMinimal_'](makeSat({ country: '' }));

    const text = node(3).textContent!.trim();

    expect(text).not.toBe('');
    expect(text).not.toBe('US');
  });
});
