import { PluginDrawer } from '@app/app/ui/plugin-drawer';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/** The footer icons are divs, so Enter and Space need a handler of their own (Pro #1022). */
describe('utility footer keyboard use', () => {
  const press = (target: HTMLElement, key: string) => {
    const evt = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

    target.dispatchEvent(evt);

    return evt;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '<div id="drawer-utility-footer"><div id="icon" class="drawer-utility-icon" tabindex="0"></div><span id="label"></span></div>';
    (new PluginDrawer() as unknown as { wireUtilityFooterListeners_(): void }).wireUtilityFooterListeners_();
  });

  it('runs the icon on Enter and on Space, and only there', () => {
    const icon = document.getElementById('icon')!;
    const click = vi.spyOn(icon, 'click').mockImplementation(() => undefined);

    expect(press(icon, 'Enter').defaultPrevented).toBe(true);
    expect(press(icon, ' ').defaultPrevented).toBe(true);
    expect(click).toHaveBeenCalledTimes(2);

    press(icon, 'a');
    press(document.getElementById('label')!, 'Enter');
    expect(click).toHaveBeenCalledTimes(2);
  });
});
