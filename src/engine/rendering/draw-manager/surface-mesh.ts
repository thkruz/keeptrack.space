/** CPU geometry submitted to the Three.js surface layer for each pane. */
export abstract class SurfaceMesh {
  id = 0;
  protected isLoaded_ = false;
  protected vertices_: Float32Array;
  protected indices_: Uint16Array;

  init(): void {
    this.initGeometry_();
    this.isLoaded_ = true;
  }

  abstract initGeometry_(): void;
}
