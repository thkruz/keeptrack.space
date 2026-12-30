import { settingsManager } from '@app/engine/core/engine-settings';
import type { Kilometers } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { SelectionVolume } from './selection-volume';

export class Box extends SelectionVolume {
  constructor() {
    super('box');
  }

  protected get enabled_(): boolean {
    return !settingsManager.isDisableSearchBox;
  }

  /** Debris screening supplies half-widths in km along radial, in-track and cross-track axes. */
  setCubeSize(u: Kilometers, v: Kilometers, w: Kilometers): void {
    vec3.set(this.halfAxes_, u, v, w);
  }
}
