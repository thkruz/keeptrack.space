import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * Static guards for the status bar height. The bar is a <footer>, and public/css/style.common.css has a global
 * `footer { padding-top: 5px !important; height: auto !important; }` rule. Without a stronger override the bar
 * rendered 27px tall (5px padding + 1px border + 21px line) while --kt-status-bar-h said 22px, so the info box
 * lifted by the variable overlapped the bar by 5px. A DOM layout read is not available in unit tests; the live
 * read (bar rect bottom - top === the variable) is done in the browser.
 */
describe('status bar height', () => {
  const css = readFileSync(resolve(__dirname, '../status-bar.css'), 'utf8');
  const globalCss = readFileSync(resolve(__dirname, '../../../../public/css/style.common.css'), 'utf8');

  it('the global footer rule that inflates the bar is still what the override targets', () => {
    expect(globalCss).toMatch(/^footer \{[^}]*height: auto !important/mu);
  });

  it('the bar overrides the global footer rule and takes its height from --kt-status-bar-h', () => {
    const block = /^footer\.kt-status-bar \{([^}]*)\}/mu.exec(css)?.[1] ?? '';

    expect(block).toMatch(/height: var\(--kt-status-bar-h, 22px\) !important;/u);
    expect(block).toMatch(/padding-top: 0 !important;/u);
    expect(block).toMatch(/margin-top: 0 !important;/u);
  });

  it('declares the bar height in one place', () => {
    const declarations = css.match(/--kt-status-bar-h: \d+px;/gu) ?? [];

    expect(declarations.filter((d) => d !== '--kt-status-bar-h: 0px;')).toEqual(['--kt-status-bar-h: 22px;']);
    expect(css).not.toMatch(/^\.kt-status-bar \{[^}]*\n {2}height: 22px;/mu);
  });
});
