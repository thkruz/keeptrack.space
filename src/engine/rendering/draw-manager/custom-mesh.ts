import { getSurfaceLayer } from '../three/surfaces';

/** Earth overlays own CPU geometry. Three.js copies dynamic fills into its frame batch. */
export abstract class CustomMesh {
  id = 0;
  protected isLoaded_ = false;
  protected vertices_: Float32Array;
  protected indices_: Uint16Array;

  init(_gl?: WebGL2RenderingContext): void {
    this.initGeometry_();
    this.isLoaded_ = true;
  }

  protected get surfaces_() {
    return getSurfaceLayer();
  }

  abstract initGeometry_(): void;

  dispose(): void {
    this.isLoaded_ = false;
  }
}
