import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { getEl, requestIdleWrite } from '@app/engine/utils/get-el';
import { TooltipsPlugin } from '../tooltips/tooltips';

/**
 * Shared pattern for info box values that need an explanation: the value shows only the short term
 * ("TEME", "LEO") followed by a small info circle whose kt-tooltip holds the explanation. The circle is
 * keyboard focusable (the tooltip plugin shows it on keyboard focus) and carries an aria-label.
 */
export const INFO_CIRCLE_CLASS = 'sat-info-circle';

const escapeAttr_ = (text: string): string => text.replace(/&/gu, '&amp;').replace(/"/gu, '&quot;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');

/** Builds the info circle element for an explanation. */
export const createInfoCircle = (explanation: string): HTMLElement => {
  const circle = document.createElement('span');

  circle.className = INFO_CIRCLE_CLASS;
  circle.tabIndex = 0;
  circle.setAttribute('role', 'img');
  circle.setAttribute('aria-label', explanation);
  circle.setAttribute('kt-tooltip', explanation);
  circle.setAttribute('kt-tooltip-tap', '');
  circle.textContent = 'i';

  return circle;
};

/** HTML form of the same markup, for static row templates. */
export const infoCircleHtml = (explanation: string): string => {
  const safe = escapeAttr_(explanation);

  return `<span class="${INFO_CIRCLE_CLASS}" tabindex="0" role="img" aria-label="${safe}" kt-tooltip="${safe}" kt-tooltip-tap>i</span>`;
};

/** Text of the row's value, ignoring the info circle when one is present. */
const rowValueText_ = (el: Element, existing: Element | null): string | null | undefined => (existing ? el.firstChild?.textContent : el.textContent);

/** True when the row already shows exactly this text and explanation, so a rewrite would be a no-op. */
const isRowUnchanged_ = (el: Element, existing: Element | null, shortText: string, explanation?: string): boolean =>
  rowValueText_(el, existing) === shortText &&
  (!existing || existing.textContent === 'i') &&
  (explanation ? existing?.getAttribute('kt-tooltip') === explanation : !existing) &&
  el.childNodes.length === (explanation ? 2 : 1);

/** True when the row is exactly a text node followed by one element (text + info circle). */
const isTextThenCircle_ = (el: Element): boolean => el.firstChild?.nodeType === Node.TEXT_NODE && el.childNodes.length === 2;

/** Updates the existing circle in place so a hovered or focused circle keeps its tooltip. */
const updateCircleInPlace_ = (el: Element, existing: HTMLElement, shortText: string, explanation: string): void => {
  (el.firstChild as Node).textContent = shortText;
  existing.textContent = 'i';
  existing.setAttribute('aria-label', explanation);
  existing.setAttribute('kt-tooltip', explanation);
  PluginRegistry.getPlugin(TooltipsPlugin)?.refreshTooltip(existing);
};

/** Replaces the row content with the text and, when explained, a fresh info circle. */
const writeFreshRow_ = (el: Element, shortText: string, explanation?: string): void => {
  el.textContent = shortText;

  if (explanation) {
    const circle = createInfoCircle(explanation);

    el.appendChild(circle);
    PluginRegistry.getPlugin(TooltipsPlugin)?.createTooltip(circle);
  }
};

const writeInfoRow_ = (id: string, shortText: string, explanation?: string): void => {
  const el = getEl(id, true);

  if (!el) {
    return;
  }

  // The info box refreshes rows about twice a second. Rewriting an unchanged row would detach a
  // focused or hovered info circle, so leave the DOM alone when nothing changed.
  const existing = el.querySelector(`.${INFO_CIRCLE_CLASS}`);

  if (isRowUnchanged_(el, existing, shortText, explanation)) {
    return;
  }

  // Same circle, new text: update it in place so a hovered or focused circle keeps its tooltip and the visible
  // tooltip follows the new selection instead of showing the previous object's text (#274)
  if (explanation && existing instanceof HTMLElement && isTextThenCircle_(el)) {
    updateCircleInPlace_(el, existing, shortText, explanation);

    return;
  }

  writeFreshRow_(el, shortText, explanation);
};

/**
 * Writes `shortText` into the element with `id`, followed by an info circle when `explanation` is given.
 * Goes through the same idle write queue as setInnerHtml so later plain writes to the element stay ordered.
 */
export const setValueWithInfo = (id: string, shortText: string, explanation?: string): void => {
  requestIdleWrite(() => writeInfoRow_(id, shortText, explanation));
};

/** Value of the Materialize dropdown input that shows a select's choice. */
const dropdownInputValue_ = (orig: HTMLSelectElement | undefined): string | undefined =>
  orig?.closest('.select-wrapper')?.querySelector<HTMLInputElement>('input.select-dropdown')?.value;

/** The visible choice of a select: first non-empty of option text, label, Materialize dropdown, copy-text. */
const chosenSelectText_ = (orig: HTMLSelectElement | undefined): string => {
  const option = orig?.selectedOptions?.[0];

  // Materialize shows the choice in input.select-dropdown; the real option elements can be empty
  return [option?.textContent, option?.label, dropdownInputValue_(orig), orig?.dataset.copyText].map((t) => (t ?? '').trim()).find((t) => t) ?? '';
};

/** Unit suffix to append to an input's value, unless the text after it already names the unit. */
const unitSuffix_ = (inp: HTMLInputElement, unit: string | undefined): string => {
  const following = inp.nextSibling?.textContent ?? '';

  return unit && !following.includes(unit) ? ` ${unit}` : '';
};

const replaceSelectsWithText_ = (cloneSelects: HTMLSelectElement[], origSelects: HTMLSelectElement[], doc: Document): void => {
  cloneSelects.forEach((sel, i) => {
    const chosen = chosenSelectText_(origSelects[i]);
    const target = sel.closest('.select-wrapper') ?? sel;

    target.replaceWith(doc.createTextNode(` ${chosen} `));
  });
};

const replaceInputsWithText_ = (clone: Element, cloneInputs: HTMLInputElement[], origInputs: HTMLInputElement[], doc: Document): void => {
  cloneInputs.forEach((inp, i) => {
    if (!clone.contains(inp)) {
      return; // removed together with a select wrapper
    }
    const orig = origInputs[i];

    if (inp.type === 'hidden') {
      inp.remove();

      return;
    }
    const suffix = unitSuffix_(inp, orig?.dataset.copyUnit);

    inp.replaceWith(doc.createTextNode(` ${orig?.value ?? ''}${suffix} `));
  });
};

/** Plain text of an info box element with the info circles ("i") left out, for copy / export. */
export const plainValueText = (el: Element | null | undefined): string => {
  if (!el) {
    return '';
  }
  const clone = el.cloneNode(true) as Element;

  clone.querySelectorAll(`.${INFO_CIRCLE_CLASS}`).forEach((c) => {
    c.remove();
  });

  // Form controls carry no useful textContent: a select lists every option, an input lists nothing.
  // Pair clone and original controls BEFORE replacing anything: a Materialize wrapper holds its own hidden input,
  // so replacing selects first would shift the input indexes.
  const origSelects = [...el.querySelectorAll('select')];
  const cloneSelects = [...clone.querySelectorAll('select')];
  const origInputs = [...el.querySelectorAll('input')];
  const cloneInputs = [...clone.querySelectorAll('input')];
  const doc = clone.ownerDocument;

  replaceSelectsWithText_(cloneSelects, origSelects, doc);
  replaceInputsWithText_(clone, cloneInputs, origInputs, doc);

  return (clone.textContent ?? '').replace(/\s+/gu, ' ').trim();
};
