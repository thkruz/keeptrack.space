import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { MobileManager } from '../mobileManager';

describe('phone tooltips and sat info box', () => {
  it('#191 keeps TooltipsPlugin enabled in phone mode (otherwise createTooltip never runs)', () => {
    expect(MobileManager.MOBILE_PLUGINS).toContain('TooltipsPlugin');
  });

  it('#195 reserves bottom padding when the floating footer override is absent', () => {
    const css = readFileSync(resolve(__dirname, '../../../plugins/sat-info-box/sat-info-box.css'), 'utf8');
    const phone = css.slice(css.lastIndexOf('@media (max-width: 639px)'));

    expect(phone).toMatch(/padding-bottom: calc\(96px/u);
  });
});
