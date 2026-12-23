import { padGlyph, padKind, renderPrompts } from '@app/app/ui/controller/controller-glyphs';
import { describe, expect, it } from 'vitest';

describe('padKind', () => {
  it.each([
    ['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'xbox'],
    ['DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'playstation'],
    ['054c-0ce6-DualSense Wireless Controller', 'playstation'],
    ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'nintendo'],
    ['Some other pad', 'xbox'],
  ])('reads %s as %s', (id, kind) => {
    expect(padKind(id)).toBe(kind);
  });
});

describe('padGlyph', () => {
  it('names face buttons by position, so the same press shows the right letter on each pad', () => {
    expect(padGlyph('south', 'xbox').textContent).toBe('A');
    expect(padGlyph('south', 'nintendo').textContent).toBe('B');
    expect(padGlyph('south', 'playstation').textContent).toBe('');
  });
});

describe('renderPrompts', () => {
  it('draws one icon per button next to its label, and again only when something changed', () => {
    const target = document.createElement('div');
    const rows = [
      [
        ['south', 'Pick'],
        [['lt', 'rt'], 'Zoom'],
      ],
    ] as Parameters<typeof renderPrompts>[1];

    renderPrompts(target, rows, 'xbox');
    expect([...target.querySelectorAll<SVGElement>('svg')].map((icon) => icon.dataset.key)).toEqual(['south', 'lt', 'rt']);
    expect(target.textContent).toContain('Pick');
    const first = target.querySelector('svg');

    renderPrompts(target, rows, 'xbox');
    expect(target.querySelector('svg')).toBe(first);
    renderPrompts(target, rows, 'playstation');
    expect(target.querySelector('svg')).not.toBe(first);
  });
});
