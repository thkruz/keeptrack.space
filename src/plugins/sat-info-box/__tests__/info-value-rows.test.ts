import { getEl } from '@app/engine/utils/get-el';
import { INFO_CIRCLE_CLASS, plainValueText, setValueWithInfo } from '../../../app/ui/info-value';

describe('info-value row writing and plain text edge cases', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="v"></div>';
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => cb());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('setValueWithInfo does nothing for an id that is not in the document', () => {
    expect(() => setValueWithInfo('missing', 'x', 'y')).not.toThrow();
    expect(document.getElementById('missing')).toBeNull();
  });

  it('leaves an unchanged plain row alone (same text node survives)', () => {
    setValueWithInfo('v', 'LEO');
    const node = getEl('v')!.firstChild;

    setValueWithInfo('v', 'LEO');

    expect(getEl('v')!.firstChild).toBe(node);
  });

  it('drops the circle when a row that had an explanation is rewritten without one', () => {
    setValueWithInfo('v', 'LEO', 'Low Earth orbit.');
    setValueWithInfo('v', 'LEO');

    expect(getEl('v')!.querySelector(`.${INFO_CIRCLE_CLASS}`)).toBeNull();
    expect(getEl('v')!.textContent).toBe('LEO');
  });

  it('rebuilds the row when the circle is not preceded by a single text node', () => {
    getEl('v')!.innerHTML = `<b>x</b><span class="${INFO_CIRCLE_CLASS}" kt-tooltip="old">i</span>`;

    setValueWithInfo('v', 'GEO', 'Geostationary.');

    expect(getEl('v')!.firstChild!.textContent).toBe('GEO');
    expect(getEl('v')!.childNodes).toHaveLength(2);
    expect(getEl('v')!.querySelector(`.${INFO_CIRCLE_CLASS}`)!.getAttribute('kt-tooltip')).toBe('Geostationary.');
  });

  it('plainValueText of a missing element is empty', () => {
    expect(plainValueText(null)).toBe('');
    expect(plainValueText(undefined)).toBe('');
  });

  it('plainValueText drops hidden inputs entirely', () => {
    document.body.innerHTML = '<div id="v">Name <input type="hidden" value="secret"></div>';

    expect(plainValueText(getEl('v'))).toBe('Name');
  });

  it('plainValueText uses the copy text of a select with no option text', () => {
    document.body.innerHTML = '<div id="v"><select data-copy-text="Fallback"></select></div>';

    expect(plainValueText(getEl('v'))).toBe('Fallback');
  });

  it('plainValueText uses the option label when its text is empty', () => {
    document.body.innerHTML = '<div id="v"><select><option label="Labelled" selected></option></select></div>';

    expect(plainValueText(getEl('v'))).toBe('Labelled');
  });

  it('plainValueText gives an empty choice for a select with nothing to show', () => {
    document.body.innerHTML = '<div id="v">A<select></select>B</div>';

    expect(plainValueText(getEl('v'))).toBe('A B');
  });

  it('plainValueText keeps an input value without a unit when none is declared', () => {
    document.body.innerHTML = '<div id="v"><input type="number"></div>';
    (document.querySelector('#v input') as HTMLInputElement).value = '12';

    expect(plainValueText(getEl('v'))).toBe('12');
  });
});
