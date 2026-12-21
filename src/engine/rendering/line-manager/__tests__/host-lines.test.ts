import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LineManager } from '../../line-manager';
import { hostLineClassNames, isHostLine } from '../host-lines';
import { RefToRefLine } from '../ref-to-ref-line';

const folder = join(__dirname, '..');

describe('host line registry', () => {
  it('lists every class in the folder that extends a host line class', () => {
    const known = new Set(hostLineClassNames());
    const declared: string[] = [];

    for (const file of readdirSync(folder).filter((f) => f.endsWith('.ts') && f !== 'host-lines.ts')) {
      const text = readFileSync(join(folder, file), 'utf8');

      for (const m of text.matchAll(/\bclass (\w+) extends (\w+)/gu)) {
        if (known.has(m[2]) || m[2] === 'Line') {
          declared.push(m[1]);
        }
      }
    }
    expect(declared.length).toBeGreaterThan(10);
    expect(declared.filter((n) => !known.has(n))).toEqual([]);
  });

  it('refuses a subclass that overrides draw and a line whose draw was replaced on the instance', () => {
    class Leak extends RefToRefLine {
      draw(): void {
        // would receive the live context
      }
    }
    const plain = new RefToRefLine([0, 0, 0] as never, [1, 1, 1] as never, [1, 0, 0, 1] as never);
    const replaced = new RefToRefLine([0, 0, 0] as never, [1, 1, 1] as never, [1, 0, 0, 1] as never);

    (replaced as unknown as { draw: unknown }).draw = () => undefined;

    expect(isHostLine(plain)).toBe(true);
    expect(isHostLine(new Leak([0, 0, 0] as never, [1, 1, 1] as never, [1, 0, 0, 1] as never))).toBe(false);
    expect(isHostLine(replaced)).toBe(false);
    expect(() => LineManager.prototype.add.call({ lines: [] } as never, new Leak([0, 0, 0] as never, [1, 1, 1] as never, [1, 0, 0, 1] as never))).toThrow(TypeError);
  });
});
