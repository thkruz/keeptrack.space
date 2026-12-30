import { settingsManager } from '@app/engine/core/engine-settings';
import { vec3 } from 'gl-matrix';
import { SelectionVolume } from './selection-volume';

export class Ellipsoid extends SelectionVolume {
  constructor(radii: vec3) {
    super('ellipsoid');
    this.setRadii(radii);
  }

  protected get enabled_(): boolean {
    return settingsManager.isDrawCovarianceEllipsoid;
  }

  /** covarianceDisplayRadii returns radial, cross-track, in-track. */
  setRadii(radii: vec3): void {
    vec3.set(this.halfAxes_, radii[0], radii[2], radii[1]);
  }
}
