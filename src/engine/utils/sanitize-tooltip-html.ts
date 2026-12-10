/**
 * Allowlist sanitizer for tooltip markup. Tooltip text arrives through the `kt-tooltip` attribute, so any
 * caller that interpolates a catalog, import or URL value into it can smuggle in markup. Locale strings use
 * a handful of inline tags (line breaks, emphasis); everything else is unwrapped or dropped here.
 */
const ALLOWED_TAGS = new Set(['B', 'BR', 'CODE', 'EM', 'I', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'U']);
const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH', 'NOSCRIPT']);

const sanitizeChildren_ = (parent: Node): void => {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      parent.removeChild(child);
      continue;
    }
    const el = child as Element;
    const tag = el.tagName.toUpperCase();

    if (DROP_WITH_CONTENT.has(tag)) {
      parent.removeChild(el);
      continue;
    }
    sanitizeChildren_(el);
    if (ALLOWED_TAGS.has(tag)) {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name !== 'class') {
          el.removeAttribute(attr.name);
        }
      }
    } else {
      // Unknown element: keep its text, lose the element (and any handlers on it)
      while (el.firstChild) {
        parent.insertBefore(el.firstChild, el);
      }
      parent.removeChild(el);
    }
  }
};

/** Returns a DocumentFragment holding only allowlisted inline markup parsed from `html` (parsed inert, nothing loads or runs). */
export const sanitizeTooltipHtml = (html: string): DocumentFragment => {
  const template = document.createElement('template');

  template.innerHTML = html; // audit: inert template parse, result is filtered below before use
  sanitizeChildren_(template.content);

  return template.content;
};
