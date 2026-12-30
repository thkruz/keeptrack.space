import { cloudEvolutionValues } from '@app/engine/rendering/draw-manager/cloud-evolution';
import type * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { CloudPattern } from '../cloud-pattern';

/** A renderer that records the size of each target drawn into */
const setup = () => {
  const sizes: string[] = [];
  let current: THREE.RenderTarget | null = null;
  const renderer = {
    autoClear: true,
    setRenderTarget: (target: THREE.RenderTarget | null) => (current = target),
    render: () => sizes.push(`${current!.width}x${current!.height}`),
  } as unknown as THREE.WebGPURenderer;
  const pattern = new CloudPattern();

  return {
    /** Draws for a day if the pattern asks for it. Returns what was drawn. */
    drawAt: (days: number, strength = 0.5): string[] => {
      const values = cloudEvolutionValues(days, strength) as unknown as Parameters<CloudPattern['draw']>[1];

      sizes.length = 0;
      if (pattern.isStale(values)) {
        pattern.draw(renderer, values);
      }

      return [...sizes];
    },
  };
};

describe('CloudPattern (#1027)', () => {
  it('draws the maps once and keeps them until a period of the clouds ends', () => {
    const { drawAt } = setup();

    expect(drawAt(3000.01)).toEqual(['2048x1024', '1024x512']);
    expect(drawAt(3000.02)).toEqual([]);
    expect(drawAt(3000.6)).toEqual([]);
    // Holes change after 18 hours
    expect(drawAt(3000.8)).toEqual(['1024x512']);
    expect(drawAt(3000.81)).toEqual([]);
  });

  it('draws again when the time goes back', () => {
    const { drawAt } = setup();

    drawAt(3000.01);
    drawAt(3010);
    expect(drawAt(3000.01)).toEqual(['1024x512']);
  });

  it('draws nothing while the clouds do not change', () => {
    expect(setup().drawAt(3000.01, 0)).toEqual([]);
  });
});
