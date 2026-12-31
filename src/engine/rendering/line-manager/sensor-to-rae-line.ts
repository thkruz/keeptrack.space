import { EciArr3 } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { RaeVec3, rae2eci } from '@ootk/src/main';
import { vec4 } from 'gl-matrix';
import { Line, LineColors, LineDescription } from './line';

export class SensorToRaeLine extends Line {
  sensor: DetailedSensor;
  rae: RaeVec3;

  constructor(sensor: DetailedSensor, rae: RaeVec3, color?: vec4) {
    super();
    this.rae = rae;
    this.sensor = sensor;
    this.color_ = color || LineColors.GREEN;
  }

  update(): void {
    const timeManager = ServiceLocator.getTimeManager();
    const gmst = timeManager.gmst;
    // Not the dot's position: a custom sensor has no dot
    const sensorEci = this.sensor.eci(timeManager.simulationTimeObj);
    const sensorEciArr = [sensorEci.x, sensorEci.y, sensorEci.z] as EciArr3;

    const raeInEci = rae2eci(this.rae, this.sensor.lla(), gmst);
    const eciArr = [raeInEci.x, raeInEci.y, raeInEci.z] as EciArr3;

    this.isDraw_ = true;

    this.updateVertBuf([eciArr, sensorEciArr]);
  }

  getDescription(): LineDescription {
    return { kind: 'sensorToRae' };
  }
}
