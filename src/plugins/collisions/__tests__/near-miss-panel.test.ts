import { setTestSettings } from '@keeptrack/plugin-api/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindScreen, screenSection } from '../near-miss-panel';

const pass = { a: 1, b: 100001, utc: '2026-11-04T00:02:00.000Z', missM: 20, speedMps: 100, radiusM: 2, pMax: 0.002 };
const file = {
  schema: 'keeptrack.close-approaches/1',
  source: 'spacetrack-gp',
  cutoff: '2026-11-03T23:55:50.000Z',
  start: '2026-11-04T00:00:00.000Z',
  end: '2026-11-11T00:00:00.000Z',
  objects: [
    { id: 1, name: '<img src="bad">', status: '', gpPayload: true },
    { id: 100001, name: 'secondary', status: '', gpPayload: true },
  ],
  events: [pass],
};

function setup(hosted: boolean) {
  const parent = document.createElement('div');

  parent.innerHTML = screenSection();
  const query = <T extends HTMLElement = HTMLElement>(name: string) => parent.querySelector(name) as T;
  const jump = vi.fn();
  const panel = bindScreen(query('#kt-near'), hosted, jump);

  return { parent, jump, query, panel };
}

const blob = (content: unknown) => ({ size: 1024, text: () => Promise.resolve(JSON.stringify(content)) });

describe('Close approaches panel', () => {
  afterEach(() => {
    setTestSettings({ offlineMode: false });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses the configured feed once and navigates to the exact selected pass without interpreting names as HTML', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(file.start));
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, headers: new Headers(), blob: () => Promise.resolve(blob(file)) });

    vi.stubGlobal('fetch', fetchMock);
    const { panel, jump, query } = setup(true);

    panel.onOpen();
    panel.onOpen();
    await vi.waitFor(() => expect(query('#kt-near-view').hidden).toBe(false));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://api.keeptrack.space/v4/close-approaches/latest',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' })
    );
    expect(query('.kt-near-pass img')).toBeNull();
    query('.kt-near-pass').click();
    expect(jump).toHaveBeenCalledWith(pass);
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(file.end));
    query('#kt-near-refresh').click();
    await vi.waitFor(() => expect(query('#kt-near-error').hidden).toBe(false));
    expect(query('.kt-near-pass')).toBeNull();
    fetchMock.mockResolvedValueOnce({ ok: false });
    query('#kt-near-refresh').click();
    await vi.waitFor(() => expect(query('#kt-near-error').hidden).toBe(false));
    expect(query('.kt-near-pass')).toBeNull();
    expect(panel.active()).toBe(true);
  });

  it('puts the action of another plugin beside each row, with the data of its pass', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(file.start));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, headers: new Headers(), blob: () => Promise.resolve(blob(file)) }));
    const parent = document.createElement('div');

    parent.innerHTML = screenSection();
    const root = parent.querySelector('#kt-near') as HTMLElement;
    const jump = vi.fn();
    const clicked = vi.fn();
    const panel = bindScreen(root, true, jump, undefined, (approach) => {
      const el = document.createElement('button');

      el.className = 'my-action';
      el.addEventListener('click', () => clicked(approach));

      return el;
    });

    panel.onOpen();
    await vi.waitFor(() => expect(root.querySelector('.my-action')).not.toBeNull());
    (root.querySelector('.my-action') as HTMLElement).click();

    expect(jump).not.toHaveBeenCalled();
    expect(clicked).toHaveBeenCalledExactlyOnceWith({
      id: 'kt-1-100001-2026-11-04T00:02:00.000Z',
      first: { noradId: 1, name: '<img src="bad">' },
      second: { noradId: 100001, name: 'secondary' },
      utc: pass.utc,
      timeMs: Date.UTC(2026, 10, 4, 0, 2),
      missDistanceKm: 0.02,
      maxProbability: 0.002,
    });
    expect(root.querySelector('.kt-near-pass .my-action')).toBeNull();
  });

  it('offers the daily GP screen on compact startup without fetching until selected', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(file.start));
    const network = vi.fn().mockResolvedValue({ ok: true, headers: new Headers(), blob: () => Promise.resolve(blob(file)) });

    vi.stubGlobal('fetch', network);
    const { panel, query } = setup(false);

    panel.onOpen();
    expect(panel.active()).toBe(false);
    expect(network).not.toHaveBeenCalled();
    expect(query('#kt-near-refresh').hidden).toBe(false);
    query('#kt-near-refresh').click();
    await vi.waitFor(() => expect(query('#kt-near-view').hidden).toBe(false));
    expect(panel.active()).toBe(true);
    expect(network).toHaveBeenCalledExactlyOnceWith('https://api.keeptrack.space/v4/close-approaches/latest', expect.objectContaining({ redirect: 'error' }));
  });

  it.each([true, false])('keeps files usable without contacting the API offline (daily=%s)', async (daily) => {
    setTestSettings({ offlineMode: true });
    const network = vi.fn();

    vi.stubGlobal('fetch', network);
    const { panel, query, parent } = setup(daily);

    panel.onOpen();
    panel.onLogin();
    query('#kt-near-refresh').click();
    expect(network).not.toHaveBeenCalled();
    expect(query('#kt-near-refresh').hidden).toBe(true);
    const input = query('#kt-near-file');

    Object.defineProperty(input, 'files', { value: [blob(file)], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(query('#kt-near-view').hidden).toBe(false));
    query('#kt-near-close').click();
    expect(query('#kt-near-view').hidden).toBe(true);
    expect(parent.classList.contains('kt-near-active')).toBe(true);
    expect(network).not.toHaveBeenCalled();
  });

  it('supersedes a pending request on login and ignores a late unauthorized response', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(file.start));
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const network = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue({ ok: true, headers: new Headers(), blob: () => Promise.resolve(blob(file)) });

    vi.stubGlobal('fetch', network);
    const { panel, query } = setup(true);

    const firstRequest = panel.onOpen();

    panel.onLogin();
    expect(network).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(query('#kt-near-view').hidden).toBe(false));
    finish(new Response(null, { status: 401 }));
    await firstRequest;
    expect(query('#kt-near-error').hidden).toBe(true);
    expect(query('#kt-near-view').hidden).toBe(false);
    expect(query('.kt-near-pass')).toBeTruthy();
  });

  it('shows a zero count for a valid, fresh GP screen with no encounters', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(file.start));
    const empty = { ...file, events: [], objects: [] };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, headers: new Headers(), blob: () => Promise.resolve(blob(empty)) }));
    const { panel, query } = setup(true);

    panel.onOpen();
    await vi.waitFor(() => expect(query('#kt-near-loading').hidden).toBe(true));
    expect(query('#kt-near-error').hidden).toBe(true);
    expect(query('#kt-near-count').textContent).toBe('0');
  });

  it('discards late files and oversized input without replacing the selected list or contacting a server', async () => {
    const network = vi.fn();

    vi.stubGlobal('fetch', network);
    const { query, parent, panel } = setup(false);
    const input = query('#kt-near-file');
    const change = (value: unknown) => {
      Object.defineProperty(input, 'files', { value: [value], configurable: true });
      input.dispatchEvent(new Event('change'));
    };
    const oversizedRead = vi.fn();

    change({ size: 13000000, text: oversizedRead });
    await vi.waitFor(() => expect(query('#kt-near-error').hidden).toBe(false));
    expect(oversizedRead).not.toHaveBeenCalled();
    let release = (_text: string) => {
      /* assigned by the pending read */
    };
    const delayed = new Promise<string>((resolve) => {
      release = resolve;
    });

    change({ size: 20, text: () => delayed });
    await Promise.resolve();
    change(blob(file));
    await vi.waitFor(() => expect(query('#kt-near-view').hidden).toBe(false));
    release('malformed');
    await delayed;
    expect(query('#kt-near-error').hidden).toBe(true);
    expect(panel.active()).toBe(true);
    expect(parent.classList.contains('kt-near-active')).toBe(true);
    query('#kt-near-close').click();
    expect(panel.active()).toBe(false);
    expect(parent.classList.contains('kt-near-active')).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });
});
