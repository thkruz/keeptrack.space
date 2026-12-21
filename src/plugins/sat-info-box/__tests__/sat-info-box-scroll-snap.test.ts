import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

describe('sat info box scroll snapping', () => {
  const css = readFileSync(resolve(__dirname, '../sat-info-box.css'), 'utf8');

  it('gives the title bar a snap point so the box rests at scrollTop 0 and the header stays in view', () => {
    expect(css).toMatch(/#sat-infobox #sat-info-header,\s*#sat-infobox \.sat-info-section-header\s*\{[^}]*scroll-snap-align:\s*start;/u);
  });

  it('keeps section headers as snap points', () => {
    expect(css).toMatch(/#sat-infobox \.sat-info-section-header\s*\{[^}]*scroll-snap-align:\s*start;/u);
  });
});
