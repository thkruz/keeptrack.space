import { UrlManager } from '@app/app/input/url-manager';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';
import { captureSelectionRequests, mockPrimaryFocus } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { resetUrlLocation, setUrlLocation } from '@test/environment/url-location';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Url = UrlManager as any;

describe('UrlManager.updateURL gating and writing', () => {
  let replaceState: ReturnType<typeof setUrlLocation>['replaceState'];
  let currentHref: string;
  let shareUrl: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment();
    vi.useFakeTimers();
    Url.lastUpdateTime_ = 0;
    settingsManager.isUpdateUrlBarLive = true;
    settingsManager.isDisableUrlBar = false;
    ({ replaceState } = setUrlLocation('http://localhost/'));
    currentHref = 'http://localhost/';
    shareUrl = vi.spyOn(UrlManager, 'getShareUrl').mockReturnValue('http://localhost/?sat=25544#frag');
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: {} } as never);
  });

  afterEach(() => {
    resetUrlLocation();
    settingsManager.isUpdateUrlBarLive = false;
    settingsManager.isDisableUrlBar = false;
    Url.lastUpdateTime_ = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('writes the share URL with # stripped after the debounce', () => {
    UrlManager.updateURL(true);

    expect(shareUrl).toHaveBeenCalledWith(true);
    expect(replaceState).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(replaceState).toHaveBeenCalledWith(null, '', 'http://localhost/?sat=25544frag');
  });

  it('falls back to window.history when no history sink is installed', () => {
    const prev = Url.historySink_;

    Url.historySink_ = null;
    const spy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);

    try {
      UrlManager.updateURL();
      vi.advanceTimersByTime(100);
      expect(spy).toHaveBeenCalledWith(null, '', 'http://localhost/?sat=25544frag');
    } finally {
      Url.historySink_ = prev;
    }
  });

  it('does nothing when live updates are off unless forced', () => {
    settingsManager.isUpdateUrlBarLive = false;
    UrlManager.updateURL();
    expect(shareUrl).not.toHaveBeenCalled();

    UrlManager.updateURL(false, true);
    expect(shareUrl).toHaveBeenCalledTimes(1);
  });

  it('throttles a second call within 250 ms', () => {
    UrlManager.updateURL();
    UrlManager.updateURL();
    expect(shareUrl).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    UrlManager.updateURL();
    expect(shareUrl).toHaveBeenCalledTimes(2);
  });

  it('skips when the ui manager has no search manager', () => {
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({} as never);
    UrlManager.updateURL();
    expect(shareUrl).not.toHaveBeenCalled();
  });

  it('skips when the URL bar is disabled', () => {
    settingsManager.isDisableUrlBar = true;
    UrlManager.updateURL();
    expect(shareUrl).not.toHaveBeenCalled();
  });

  it('skips a URL that is too long', () => {
    shareUrl.mockReturnValue(`http://localhost/?q=${'a'.repeat(5000)}`);
    UrlManager.updateURL();
    vi.advanceTimersByTime(200);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('skips the write when the URL already matches the location', () => {
    shareUrl.mockReturnValue(currentHref);
    UrlManager.updateURL();
    vi.advanceTimersByTime(200);
    expect(replaceState).not.toHaveBeenCalled();
  });
});

describe('UrlManager.handleIntldesParam_', () => {
  let selectSat: ReturnType<typeof vi.fn>;
  const toast = vi.fn();
  let catalog: { intlDes2id: ReturnType<typeof vi.fn>; getObject: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    setupStandardEnvironment();
    toast.mockReset();
    catalog = { intlDes2id: vi.fn(), getObject: vi.fn() };
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
    ({ selectSat } = captureSelectionRequests());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('selects an active catalog object found by international designator', () => {
    catalog.intlDes2id.mockReturnValue(42);
    catalog.getObject.mockReturnValue({ active: true });

    Url.handleIntldesParam_('1998-067a');

    expect(catalog.intlDes2id).toHaveBeenCalledWith('1998-067A');
    expect(selectSat).toHaveBeenCalledWith(42);
    expect(toast).not.toHaveBeenCalled();
  });

  it('toasts not-found for an unknown designator, and for an inactive object', () => {
    catalog.intlDes2id.mockReturnValue(null);
    Url.handleIntldesParam_('zzzz-999z');
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toContain('ZZZZ-999Z');

    catalog.intlDes2id.mockReturnValue(7);
    catalog.getObject.mockReturnValue({ active: false });
    Url.handleIntldesParam_('zzzz-999z');
    expect(toast).toHaveBeenCalledTimes(2);
    expect(selectSat).not.toHaveBeenCalled();
  });
});
