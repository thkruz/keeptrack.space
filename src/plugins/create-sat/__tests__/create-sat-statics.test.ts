/* eslint-disable dot-notation */
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { CreateSat } from '@app/plugins/create-sat/create-sat';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { saveAs } from 'file-saver';
import { vi } from 'vitest';

vi.mock('file-saver', () => ({ saveAs: vi.fn() }));

const P = CreateSat.elementPrefix;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CS = CreateSat as any;

const mount = (ids: string[]): void => {
  document.body.innerHTML = ids.map((id) => `<input id="${P}-${id}" />`).join('');
};
const el = (id: string): HTMLInputElement => document.getElementById(`${P}-${id}`) as HTMLInputElement;

describe('CreateSat.wireEpochTimestamp_', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    mount(['epochiso', 'year', 'day']);
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('fills year and day from a valid timestamp and tells the caller', () => {
    const applied = vi.fn();

    CS.wireEpochTimestamp_(P, applied);
    el('epochiso').value = '2026-01-01T12:00:00Z';
    el('epochiso').dispatchEvent(new Event('change'));

    expect(el('year').value).toBe('26');
    expect(el('day').value).toBe('001.50000000');
    expect(el('epochiso').classList.contains('invalid')).toBe(false);
    expect(applied).toHaveBeenCalledTimes(1);
  });

  it('flags an invalid timestamp and warns without touching the fields', () => {
    const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    toast.mockClear();
    const applied = vi.fn();

    CS.wireEpochTimestamp_(P, applied);
    el('year').value = '25';
    el('epochiso').value = 'not a date';
    el('epochiso').dispatchEvent(new Event('change'));

    expect(el('epochiso').classList.contains('invalid')).toBe(true);
    expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.caution, true);
    expect(el('year').value).toBe('25');
    expect(applied).not.toHaveBeenCalled();
  });

  it('ignores a cleared timestamp', () => {
    const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    toast.mockClear();
    const applied = vi.fn();

    CS.wireEpochTimestamp_(P, applied);
    el('epochiso').value = '   ';
    el('epochiso').dispatchEvent(new Event('change'));

    expect(toast).not.toHaveBeenCalled();
    expect(applied).not.toHaveBeenCalled();
  });

  it('rewrites the timestamp when year or day is edited and flags invalid typed epochs', () => {
    CS.wireEpochTimestamp_(P, vi.fn());
    el('year').value = '26';
    el('day').value = '001.50000000';
    el('day').dispatchEvent(new Event('input'));

    expect(el('epochiso').value).toContain('2026-01-01T12:00:00');
    expect(el('epochiso').classList.contains('invalid')).toBe(false);

    el('day').value = '999';
    el('year').dispatchEvent(new Event('input'));

    expect(el('epochiso').value).toBe('');
    expect(el('epochiso').classList.contains('invalid')).toBe(true);
  });

  it('wires nothing when one of the three fields is missing', () => {
    mount(['epochiso', 'year']);
    const spy = vi.spyOn(el('epochiso'), 'addEventListener');

    CS.wireEpochTimestamp_(P, vi.fn());

    expect(spy).not.toHaveBeenCalled();
  });
});

describe('CreateSat period and mean motion converters', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    mount(['per', 'meanmo']);
    CreateSat.prototype['setupPeriodMeanMotionConverters_'].call({});
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('converts a typed period to a padded mean motion, reformats the period and signals input', () => {
    const input = vi.fn();

    el('meanmo').addEventListener('input', input);
    el('per').value = '90';
    el('per').dispatchEvent(new Event('change'));

    expect(el('meanmo').value).toBe('16.00000');
    expect(el('per').value).toBe('090.0000');
    expect(input).toHaveBeenCalledTimes(1);
  });

  it('leaves everything alone for an empty period or mean motion', () => {
    el('meanmo').value = 'x';
    el('per').dispatchEvent(new Event('change'));
    el('per').value = 'y';
    el('meanmo').value = '';
    el('meanmo').dispatchEvent(new Event('change'));

    expect(el('meanmo').value).toBe('');
    expect(el('per').value).toBe('y');
  });

  it('converts a typed mean motion to a padded period', () => {
    el('meanmo').value = '16';
    el('meanmo').dispatchEvent(new Event('change'));

    expect(el('per').value).toBe('090.0000');
    expect(el('meanmo').value).toBe(CS.formatMeanMotion_('16'));
  });

  it('warns instead of throwing when the mean motion conversion fails', () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    vi.spyOn(CS, 'formatMeanMotion_').mockImplementation(() => {
      throw new Error('bad format');
    });
    el('meanmo').value = '16';
    el('meanmo').dispatchEvent(new Event('change'));

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('bad format'));
  });

  it('reports a failing period conversion through the error manager', () => {
    const error = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

    vi.spyOn(Number.prototype, 'toFixed').mockImplementation(() => {
      throw new Error('toFixed broke');
    });
    el('per').value = '90';
    el('per').dispatchEvent(new Event('change'));
    vi.restoreAllMocks();

    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('CreateSat.exportTLE_', () => {
  const TLE1 = '1 25544U 98067A   26001.50000000  .00016717  00000-0  10270-3 0  9006';
  const TLE2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000    19';
  let toast: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment();
    mount(['scc']);
    el('scc').value = '90001';
    toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
    toast.mockClear();
    vi.mocked(saveAs).mockClear();
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const stubSat = (sat: unknown) => {
    const catalog = ServiceLocator.getCatalogManager();

    vi.spyOn(catalog, 'sccNum2Id').mockReturnValue(5 as never);
    vi.spyOn(catalog, 'getObject').mockReturnValue(sat as never);
  };

  it('saves the two TLE lines as <scc>.tle and confirms', () => {
    stubSat({ tle1: TLE1, tle2: TLE2 });
    const prevent = vi.fn();

    CS.exportTLE_({ preventDefault: prevent });

    expect(prevent).toHaveBeenCalled();
    expect(saveAs).toHaveBeenCalledTimes(1);
    const [blob, name] = vi.mocked(saveAs).mock.calls[0] as [Blob, string];

    expect(name).toBe('90001.tle');
    expect(blob.size).toBe(`${TLE1}\n${TLE2}`.length);
    expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.normal, true);
  });

  it.each([[null], [{ tle1: TLE1 }], [{ tle2: TLE2 }]])('toasts an error and saves nothing for %j', (sat) => {
    stubSat(sat);

    CS.exportTLE_({ preventDefault: vi.fn() });

    expect(saveAs).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.error, true);
  });

  it('reports a failure through the error manager and toasts', () => {
    const error = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

    vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id').mockImplementation(() => {
      throw new Error('lookup failed');
    });

    CS.exportTLE_({ preventDefault: vi.fn() });

    expect(error).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.error, true);
  });
});

describe('CreateSat.createWalkerSubmit_', () => {
  const ids = ['alt', 'inc', 'total', 'planes', 'phasing', 'prefix'].map((x) => `walker-${x}`);
  let toast: ReturnType<typeof vi.spyOn>;
  let doSearch: ReturnType<typeof vi.spyOn>;

  const fill = (over: Record<string, string> = {}) => {
    const values: Record<string, string> = { alt: '550', inc: '53', total: '4', planes: '2', phasing: '1', prefix: 'WLK', ...over };

    for (const [k, v] of Object.entries(values)) {
      el(`walker-${k}`).value = v;
    }
  };

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = `${ids.map((id) => `<input id="${P}-${id}" />`).join('')}<div id="${P}-walker-error" hidden></div>`;
    (ServiceLocator.getCatalogManager() as unknown as { objectCache: unknown[] }).objectCache = Array.from({ length: 10 }, (_, i) => ({
      isSatellite: () => true,
      country: 'ANALSAT',
      sccNum: String(90_000 + i),
    }));
    (ServiceLocator.getTimeManager() as unknown as { simulationTimeObj: Date }).simulationTimeObj = new Date(Date.UTC(2026, 10, 12));
    toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
    doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);
    toast.mockClear();
    doSearch.mockClear();
  });
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('shows the validation message and creates nothing when inputs are invalid', () => {
    const submit = vi.spyOn(CS, 'submitTle_').mockImplementation(() => undefined);

    fill({ alt: '100' });
    CS.createWalkerSubmit_();

    const msg = document.getElementById(`${P}-walker-error`) as HTMLElement;

    expect(msg.textContent).toBe('Altitude must be 160 to 400000 km.');
    expect(msg.hidden).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('shows the planning message when there are no free analyst slots', () => {
    const submit = vi.spyOn(CS, 'submitTle_').mockImplementation(() => undefined);

    (ServiceLocator.getCatalogManager() as unknown as { objectCache: unknown[] }).objectCache = [];
    fill();
    CS.createWalkerSubmit_();

    expect((document.getElementById(`${P}-walker-error`) as HTMLElement).textContent).not.toBe('');
    expect(submit).not.toHaveBeenCalled();
  });

  it('submits one quiet request per member, then searches the prefix and reports the count', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    // the live plugin's scope reports the action under its own id
    new CreateSat();
    const submit = vi.spyOn(CS, 'submitTle_').mockImplementation((req: { onSuccess: () => void }) => req.onSuccess());

    fill();
    CS.createWalkerSubmit_();

    expect(submit).toHaveBeenCalledTimes(4);
    expect(submit.mock.calls[0][0]).toMatchObject({ quiet: true });
    expect(doSearch).toHaveBeenCalledWith('WLK');
    expect(emit).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, 'CreateSat');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('4'), ToastMsgType.normal, true);
    expect((document.getElementById(`${P}-walker-error`) as HTMLElement).hidden).toBe(true);
  });

  it('counts failures, warns with a caution toast and skips the search when nothing was created', () => {
    const submit = vi.spyOn(CS, 'submitTle_').mockImplementation((req: { onFieldError: () => void }) => req.onFieldError());

    fill();
    CS.createWalkerSubmit_();

    expect(submit).toHaveBeenCalledTimes(4);
    expect(doSearch).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.caution, true);
  });

  it('counts a resubmit request as a failure as well', () => {
    vi.spyOn(CS, 'submitTle_').mockImplementation((req: { resubmit: () => void }) => req.resubmit());

    fill();
    CS.createWalkerSubmit_();

    expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.caution, true);
  });
});
