import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrack } from '@app/keeptrack';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { VcrPlugin } from '@app/plugins/vcr/vcr';
import { setupStandardEnvironment } from '../../../../test/environment/standard-env';

describe('VcrPlugin narrow popover keyboard and click handling', () => {
  let vcr: HTMLElement;
  let status: HTMLElement;

  const press = (key: string, target: EventTarget = status) => {
    const evt = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

    target.dispatchEvent(evt);

    return evt;
  };

  const added: Array<[string, EventListenerOrEventListenerObject]> = [];
  const realAdd = document.addEventListener.bind(document);

  beforeEach(() => {
    // Each init adds document listeners; record them so every test starts with exactly one set.
    vi.spyOn(document, 'addEventListener').mockImplementation(((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
      added.push([type, fn]);
      realAdd(type, fn, opts as AddEventListenerOptions);
    }) as typeof document.addEventListener);
    setupStandardEnvironment([TopMenu]);
    KeepTrack.getInstance().containerRoot.innerHTML += '<div id="nav-wrapper"><div id="datetime-status">LIVE</div><ul id="nav-top-right"></ul></div>';
    new VcrPlugin().init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    vcr = document.getElementById('vcr-container')!;
    status = document.getElementById('datetime-status')!;
    vcr.classList.remove('vcr-popover-open');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [type, fn] of added.splice(0)) {
      document.removeEventListener(type, fn);
    }
  });

  it('Enter and Space on the clock label toggle the popover and swallow the key', () => {
    const enter = press('Enter');

    expect(enter.defaultPrevented).toBe(true);
    expect(vcr.classList.contains('vcr-popover-open')).toBe(true);

    const space = press(' ');

    expect(space.defaultPrevented).toBe(true);
    expect(vcr.classList.contains('vcr-popover-open')).toBe(false);
  });

  it('ignores Enter outside the clock label and unrelated keys on it', () => {
    press('Enter', document.body);
    press('a');

    expect(vcr.classList.contains('vcr-popover-open')).toBe(false);
  });

  it('Escape closes an open popover', () => {
    status.click();
    expect(vcr.classList.contains('vcr-popover-open')).toBe(true);

    press('Escape', document.body);

    expect(vcr.classList.contains('vcr-popover-open')).toBe(false);
  });

  it('a click inside the container keeps the popover open', () => {
    status.click();
    expect(vcr.classList.contains('vcr-popover-open')).toBe(true);

    vcr.click();

    expect(vcr.classList.contains('vcr-popover-open')).toBe(true);
  });
});
