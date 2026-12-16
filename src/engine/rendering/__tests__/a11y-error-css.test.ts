import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('a11y-error.css', () => {
  const css = readFileSync(join(__dirname, '..', 'a11y-error.css'), 'utf8');

  it('keeps the error red (danger token with the original red fallback), not the accent', () => {
    expect(css).not.toContain('--kt-accent');
    expect(css.match(/var\(--kt-danger, #ba160c\)/gu)).toHaveLength(3);
  });
});
