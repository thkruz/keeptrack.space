import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The plugin stylesheet and responsive-lg.css are separate bundle chunks, so their order in the page depends on
 * module evaluation timing. Both set the box width, so the large-screen rule must outrank the base rule by
 * specificity, never by position (merge regression: the box rendered 100% wide over the canvas at 1920 px).
 */
const root = join(__dirname, '..', '..', '..', '..');
const base = readFileSync(join(root, 'src/plugins/sat-info-box/sat-info-box.css'), 'utf8');
const large = readFileSync(join(root, 'public/css/responsive-lg.css'), 'utf8');

/** [ids, classes-and-attributes, elements] of one compound-selector chain. */
function specificity(selector: string): [number, number, number] {
  const ids = (selector.match(/#[\w-]+/gu) ?? []).length;
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!not)[\w-]+/gu) ?? []).length;
  const elements = (selector.replace(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|:[\w-]+/gu, ' ').match(/(?:^|[\s>+~])[a-z][\w-]*/gu) ?? []).length;

  return [ids, classes, elements];
}

function baseSelectorOwning(css: string, declaration: RegExp): string[] {
  const out: string[] = [];

  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (declaration.test(match[2])) {
      out.push(match[1].trim().split('\n').pop() ?? '');
    }
  }

  return out;
}

describe('info box width rules do not depend on stylesheet order', () => {
  it('the 1024 px rule in responsive-lg.css outranks the base #sat-infobox width: 100% rule', () => {
    const baseSelectors = baseSelectorOwning(base, /^\s*display: none;[\s\S]*width: 100%/u).filter((s) => s.includes('#sat-infobox'));
    const largeSelectors = baseSelectorOwning(large, /width: 360px/u).filter((s) => s.includes('#sat-infobox'));

    expect(baseSelectors).toEqual(['#sat-infobox']);
    expect(largeSelectors).toHaveLength(1);

    const [bi, bc, be] = specificity(baseSelectors[0]);
    const [li, lc, le] = specificity(largeSelectors[0]);
    const larger = li > bi || (li === bi && (lc > bc || (lc === bc && le > be)));

    expect(larger).toBe(true);
  });

  it('the 640 px and 1024 px .sat-info-value width rules outrank the base width: 45% rule', () => {
    const small = readFileSync(join(root, 'public/css/responsive-sm.css'), 'utf8');
    const baseSelectors = baseSelectorOwning(base, /float: right;[\s\S]*width: 45%/u).filter((s) => s.endsWith('.sat-info-value') && !s.includes('>'));
    const smallSelectors = baseSelectorOwning(small, /width: 65%/u).filter((s) => /\.sat-info-value\b/u.test(s));
    const largeSelectors = baseSelectorOwning(large, /width: 220px/u).filter((s) => /\.sat-info-value\b/u.test(s));

    expect(baseSelectors).toEqual(['.sat-info-value']);
    expect(smallSelectors).toHaveLength(1);
    expect(largeSelectors).toHaveLength(1);

    const outranks = (a: [number, number, number], b: [number, number, number]) => a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));

    expect(outranks(specificity(smallSelectors[0]), specificity(baseSelectors[0]))).toBe(true);
    expect(outranks(specificity(largeSelectors[0]), specificity(baseSelectors[0]))).toBe(true);
  });
});
