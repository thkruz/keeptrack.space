import type { SurfaceLayer } from '../three/surface-layer';
import type { SurfaceMesh } from './surface-mesh';

export abstract class CustomMeshFactory<T extends SurfaceMesh> {
  meshes: T[] = [];

  remove(id: number) {
    this.meshes.splice(id, 1);
  }

  clear() {
    this.meshes = [];
  }

  add(mesh: T) {
    mesh.init();
    mesh.id = this.meshes.length;
    this.meshes.push(mesh);
  }

  protected abstract create_(...args: unknown[]): void;
  public generateMesh(...args: unknown[]): void {
    if (this.checkCacheForMesh_(...args)) {
      // Mesh already exists
      return;
    }
    this.create_(...args);
  }
  abstract checkCacheForMesh_(...args: unknown[]): T | undefined;
  abstract drawAll(surfaces: SurfaceLayer): void;
}
