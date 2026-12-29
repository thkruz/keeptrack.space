import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

describe('mesh fragment shader eclipse ambient (#432)', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'three', 'model-materials.ts'), 'utf8');

  it('raises the ambient floor in eclipse but keeps 0.1 when sunlit', () => {
    expect(src).toContain('mix(light.mul(0.1).add(0.32), 0.1, sunAmount)');
  });
});
