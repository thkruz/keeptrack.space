import { ServiceLocator } from '@app/engine/core/service-locator';
import { describe, expect, it, vi } from 'vitest';
import type { getSurfaceLayer } from '../../three/surfaces';
import { CustomMesh } from '../custom-mesh';

class Overlay extends CustomMesh {
  initGeometry_(): void {
    this.vertices_ = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    this.indices_ = new Uint16Array([0, 1, 2]);
  }
  get batch() {
    return this.isLoaded_ ? this.surfaces_ : null;
  }
}

describe('CustomMesh', () => {
  it('only exposes a ready overlay to the current Three.js surface layer', () => {
    const mesh = new Overlay();
    const first = {} as NonNullable<ReturnType<typeof getSurfaceLayer>>;
    const next = {} as NonNullable<ReturnType<typeof getSurfaceLayer>>;
    const renderer = vi
      .spyOn(ServiceLocator, 'getRenderer')
      .mockReturnValueOnce({ threeHost: { surfaces: first } } as never)
      .mockReturnValueOnce({ threeHost: { surfaces: next } } as never);
    expect(mesh.batch).toBeNull();
    mesh.init();
    expect(mesh.batch).toBe(first);
    expect(mesh.batch).toBe(next);
    renderer.mockRestore();
    mesh.dispose();
    expect(mesh.batch).toBeNull();
  });

  it('keeps CPU geometry independent of WebGL buffers', () => {
    const createBuffer = vi.fn();
    const mesh = new Overlay();
    mesh.init({ createBuffer } as never);
    expect(mesh['indices_']).toEqual(new Uint16Array([0, 1, 2]));
    expect(mesh['vertices_'].length).toBe(9);
    expect(createBuffer).not.toHaveBeenCalled();
  });
});
