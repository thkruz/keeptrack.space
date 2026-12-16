import { EciArr3, SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { OemObject } from '@app/engine/objects/oem-object';
import { Satellite } from '@ootk/src/main';
import { CelestialBody } from '../draw-manager/celestial-bodies/celestial-body';
import { Line, LineColors, LineDescription } from './line';

export class SatToCelestialBodyLine extends Line {
  private readonly sat: Satellite | OemObject;
  private readonly body: SolarBody;

  constructor(sat: Satellite | OemObject, body: SolarBody) {
    super();
    this.sat = sat;
    this.body = body;
    this.color_ = LineColors.CYAN;
  }

  update(): void {
    const eci = this.sat.eci(ServiceLocator.getTimeManager().simulationTimeObj);

    if (!eci) {
      this.isGarbage = true;

      return;
    }

    const eciArr = [eci.position.x, eci.position.y, eci.position.z] as EciArr3;

    this.updateVertBuf([eciArr, (ServiceLocator.getScene().getBodyById(this.body) as CelestialBody).position]);
  }

  getDescription(): LineDescription {
    return { kind: 'satToBody', detail: this.sat.name };
  }
}
