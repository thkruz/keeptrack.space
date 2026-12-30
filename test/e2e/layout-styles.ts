import type { Page } from '@playwright/test';
import type { LayoutViolation } from './layout-invariants';

/** Check the winning declarations in the loaded app. A missing target must never silently pass. */
export async function collectStyleViolations(page: Page, root: string): Promise<LayoutViolation[]> {
  if (!['#custom-sensor-menu', '#watchlist-menu', '#settings-menu', '#sat-infobox', '#plugin-drawer'].includes(root)) {
    return [];
  }

  return page.evaluate((scope) => {
    const violations: LayoutViolation[] = [];
    const phone = matchMedia('(max-width: 639px)').matches;
    const check = (selector: string, properties: Record<string, string>) => {
      const elements = document.querySelectorAll(selector);
      const report = (detail: string) => violations.push({ rule: 'computed-style', selector, detail });

      if (!elements.length) {
        report('missing element');

        return;
      }
      for (const element of elements) {
        const style = getComputedStyle(element);

        for (const [property, expected] of Object.entries(properties)) {
          const actual = style.getPropertyValue(property);

          if (actual !== expected) {
            report(`${property} is ${actual}, expected ${expected}`);

            return;
          }
        }
      }
    };

    if (scope === '#custom-sensor-menu') {
      check('#custom-sensor-menu .input-field > label', { 'white-space': 'normal', 'text-overflow': 'clip' });
      check('#cs-add-replace-note', { 'padding-left': '21px' });
      // Never pinned: a sticky Add button covered the fields above it (#154, #1019).
      check('#cs-submit', { position: 'relative' });
    }
    if (scope === '#watchlist-menu') {
      check('#watchlist-menu .watchlist-add-row .input-field', { 'margin-bottom': '0px' });
      check('#watchlist-menu .watchlist-add-row .input-field input', { 'margin-bottom': '0px' });
    }
    if (scope === '#settings-menu' && phone) {
      check('#settings-filter', { height: '44px' });
      check('#settings-menu', { 'z-index': '101' });
    }
    if (scope === '#sat-infobox') {
      check('#sat-infobox #sat-info-header', { 'scroll-snap-align': 'start' });
      check('#sat-infobox .sat-info-section-header', { 'scroll-snap-align': 'start' });
      check('#sat-infobox .sat-info-key', { 'max-width': '128px' });
      // Long mission sections used to clip at 1000px. Some builds omit the mission plugin.
      check('#sat-infobox .sat-info-section:not(.collapsed), #sat-mission-data:not(.collapsed)', { 'max-height': '5000px' });
      if (!phone) {
        check('footer.kt-status-bar', { height: getComputedStyle(document.body).getPropertyValue('--kt-status-bar-h').trim(), 'padding-top': '0px', 'margin-top': '0px' });
      } else {
        check('#drawer-utility-footer', { width: '48px', height: '48px', bottom: '0px' });
        check('#sat-infobox', { 'border-bottom-width': '48px' });
        check('#sat-infobox .sat-info-key .sat-info-help-icon', { width: '44px', height: '30px' });
        check('#sat-infobox .sat-info-row', { 'padding-block-start': '0px', 'padding-block-end': '0px' });
        check('#sat-infobox .sat-info-row:has(.sat-info-copyable, .sat-info-circle, .sat-info-key--help, .sat-info-key[kt-tooltip])', { 'min-height': '44px' });
        check('#sat-infobox .sat-info-row:not(:has(.sat-info-copyable, .sat-info-circle, .sat-info-key--help, .sat-info-key[kt-tooltip], .sat-info-copy-values))', { 'min-height': '30px' });
      }
    }
    if (scope === '#plugin-drawer' && phone) {
      check('#drawer-close-btn', { display: 'flex', position: 'sticky', top: '0px' });
      check('#plugin-drawer .drawer-group-header', { 'min-height': '44px' });
      check('#drawer-user-account', { order: '-2' });

      // A toast may cover drawer items. Only its actions may intercept taps.
      const existing = document.getElementById('toast-container');
      const container = existing ?? document.createElement('div');
      const toast = document.createElement('div');

      if (!existing) {
        container.id = 'toast-container';
        document.body.append(container);
      }
      toast.className = 'toast';
      toast.innerHTML = '<button>Action</button><a href="#">Link</a>';
      container.append(toast);
      check('#toast-container .toast', { 'pointer-events': 'none' });
      check('#toast-container .toast :is(button, a)', { 'pointer-events': 'auto' });
      toast.remove();
      if (!existing) {
        container.remove();
      }
    }

    return violations;
  }, root);
}
