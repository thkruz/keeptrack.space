import { sanitizeTooltipHtml } from '../sanitize-tooltip-html';

const render = (html: string): string => {
  const div = document.createElement('div');

  div.appendChild(sanitizeTooltipHtml(html));

  return div.innerHTML;
};

describe('sanitizeTooltipHtml', () => {
  it('keeps allowlisted inline markup', () => {
    expect(render('Inc: 5<br/>Alt: <b class="x">9</b>')).toBe('Inc: 5<br>Alt: <b class="x">9</b>');
  });

  it('drops img and its handlers', () => {
    expect(render('<img src=x onerror=alert(1)>name')).toBe('name');
  });

  it('strips attributes from allowed tags', () => {
    expect(render('<span onclick="x()" style="a:b">t</span>')).toBe('<span>t</span>');
  });

  it('removes script and svg content, unwraps unknown tags', () => {
    expect(render('<script>alert(1)</script><svg onload=alert(1)></svg><a href="javascript:x">link</a>')).toBe('link');
  });
});
