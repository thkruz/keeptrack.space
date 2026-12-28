/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */
/* eslint-disable camelcase */

import { settingsManager } from '@app/engine/core/engine-settings';
import { EciArr3, SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { DEG2RAD, Kilometers, TemeVec3 } from '@ootk/src/main';
import { Body, RotationAxis as rotationAxis } from 'astronomy-engine';
import { mat4, vec2, vec3 } from 'gl-matrix';
import type { Texture } from 'three/webgpu';
import { getSceneryLayer, registerSceneryLook } from '../three/scenery';
import type { ThreeView } from '../three/three-host';
import { skySphere } from './sky-sphere';

registerSceneryLook('sunDisc', async () => (await import('../three/god-rays-look')).sunDiscLook);
export enum SunTextureQuality {
  POTATO = '512',
  LOW = '1k',
  MEDIUM = '2k',
  HIGH = '4k',
}

// Plain types for the Sun on three.js (fx/god-rays has the matching ones). No three.js types: these classes are public.
/** `vertices` holds `stride` numbers per vertex and starts each with the position */
export interface SunShape {
  vertices: Float32Array;
  stride: number;
  indices: Uint16Array | Uint32Array;
}

/** Something that hides the Sun */
export interface SunOccluder {
  shape: SunShape;
  matrix: ArrayLike<number>;
}

/** The Sun in this frame, with its picture still in the hands of the engine */
export interface SunSurface {
  shape: SunShape;
  matrix: ArrayLike<number>;
  size: number;
  picture: Texture;
  lightDirection: ArrayLike<number>;
  textureBlend: number;
  time: number;
  isTexture: boolean;
}

export interface SunEffectInput {
  width: number;
  height: number;
  projection: ArrayLike<number>;
  view: ArrayLike<number>;
  sun: SunSurface;
  occluders: readonly SunOccluder[];
}

/** The parts of a ThreeView that the Sun reads. The whole view goes on to three.js. */
export interface SunView {
  projection: ArrayLike<number>;
  view: ArrayLike<number>;
  stage: string;
}

export class Sun {
  private readonly shape_ = skySphere(696340, 32);
  /** The distance scalar for the sun. */
  readonly DISTANCE_FROM_EARTH = 149600000;

  /** The device that owns the scene resources. */
  private graphics_: GraphicsDevice;
  /** Whether the sun has been loaded. */
  private isLoaded_ = false;
  /** The model view matrix. */
  private readonly modelViewMatrix_ = mat4.create();

  /** The position of the sun in TEME ECI coordinates. */
  eci: TemeVec3 = { x: 0 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };
  private pictureRequested_ = false;
  private picture_: Texture | null = null;
  /** The position of the sun in WebGL coordinates accounting for worldShift
   * from earth. This is NOT the same as the eci parameter */
  position = [0, 0, 0] as vec3;
  sizeRandomFactor_ = 0.0;
  /**
   * Keeps the last 1 sun direction calculations in memory to avoid unnecessary calculations.
   */
  sunDirectionCache: { jd: number; sunDirection: EciArr3 } = { jd: 0, sunDirection: [0, 0, 0] };
  textureDirection = [0, 0] as vec2;
  rotation: vec3 = [0, 0, 0];
  lastUpdateTime: number;

  drawWithThree(view: SunView, earthLightDirection: vec3): boolean {
    const layer = getSceneryLayer();
    const surface = layer && this.surface(earthLightDirection);

    if (!surface) {
      return false;
    }
    const { shape, matrix, picture, size, lightDirection, textureBlend, time, isTexture } = surface;

    layer.begin(view as ThreeView);
    try {
      return layer.add({
        owner: this,
        kind: 'sunDisc',
        shape: shape as { vertices: Float32Array; indices: Uint16Array | Uint32Array },
        matrix,
        values: { size, lightDirection, textureBlend, time, isTexture: isTexture ? 1 : 0 },
        pictures: { sun: { source: picture } },
      });
    } finally {
      layer.finish();
    }
  }

  /** What three.js needs to show the Sun in this frame. Null while something of it is missing. */
  surface(earthLightDirection: vec3): SunSurface | null {
    const picture = this.picture_;
    if (!picture) {
      if (this.isLoaded_ && settingsManager.isDrawSun && !this.pictureRequested_) {
        void this.loadPicture_().catch((err) => errorManagerInstance.warn('Sun texture failed to load', err));
      }
      return null;
    }

    return { ...this.frameNumbers_(earthLightDirection), shape: this.shape_, matrix: this.modelViewMatrix_, picture };
  }

  private async loadPicture_(): Promise<void> {
    this.pictureRequested_ = true;
    const quality = settingsManager.sunTextureQuality ?? SunTextureQuality.POTATO;
    this.picture_ = await StaticImages.load(this.graphics_, `${settingsManager.installDirectory}textures/sun${quality}.jpg`);
  }

  async init(graphics: GraphicsDevice): Promise<void> {
    this.graphics_ = graphics;
    this.picture_?.dispose?.();
    this.picture_ = null;
    this.pictureRequested_ = false;
    if (settingsManager.isDrawSun) await this.loadPicture_();
    this.isLoaded_ = true;

    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, () => {
      this.updateEci();
    });
  }

  /**
   * This is run once per frame to update the sun's position.
   */
  update() {
    if (!this.isLoaded_) {
      return;
    }

    const worldShift = Scene.getInstance().worldShift as [number, number, number];

    this.position[0] = this.eci.x + worldShift[0];
    this.position[1] = this.eci.y + worldShift[1];
    this.position[2] = this.eci.z + worldShift[2];

    mat4.identity(this.modelViewMatrix_);

    // Translate the sphere to the sun position
    mat4.translate(this.modelViewMatrix_, this.modelViewMatrix_, this.position);

    /*
     * Since everything is drawn in ECI with the north pole aligned to the +Z axis,
     * we need to rotate the sun to match the Earth's current orientation.
     * This is only necessary if the Earth or Moon is the center body.
     * TODO: We should be rotating the unvierse not just the sun
     */
    if (settingsManager.centerBody === SolarBody.Earth || settingsManager.centerBody === SolarBody.Moon) {
      const ros = rotationAxis(Body.Earth, ServiceLocator.getTimeManager().simulationTimeObj);

      mat4.rotateY(this.modelViewMatrix_, this.modelViewMatrix_, (ros.dec - 90) * DEG2RAD);
    }

    if (settingsManager.centerBody === SolarBody.Sun) {
      this.rotation[0] += 0.001 * (Math.random() - 0.5);
      this.rotation[1] += 0.001 * (Math.random() - 0.5);
      this.rotation[2] += 0.001 * (Math.random() - 0.5);

      // Trend back to 0 over time
      this.rotation[0] *= 0.99;
      this.rotation[1] *= 0.99;
      this.rotation[2] *= 0.99;

      // Clamp the rotation to prevent it from getting too large
      this.rotation[0] = Math.max(-15 * DEG2RAD, Math.min(15 * DEG2RAD, this.rotation[0]));
      this.rotation[1] = Math.max(-15 * DEG2RAD, Math.min(15 * DEG2RAD, this.rotation[1]));
      this.rotation[2] = Math.max(-15 * DEG2RAD, Math.min(15 * DEG2RAD, this.rotation[2]));

      // Apply the rotation
      mat4.rotateX(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[0]);
      mat4.rotateY(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[1]);
      mat4.rotateZ(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[2]);
    }
  }

  getEci(simulationTimeObj: Date): EciArr3 {
    if (ServiceLocator.getTimeManager().simulationTimeObj.getTime() === simulationTimeObj.getTime()) {
      return [this.eci.x, this.eci.y, this.eci.z];
    }

    // Do not cache a position for another time: the renderer's eci must stay at the simulation time
    const eci = Scene.getInstance().earth.getTeme(simulationTimeObj, SolarBody.Sun).position.toArray();

    return [<Kilometers>-eci[0], <Kilometers>-eci[1], <Kilometers>-eci[2]];
  }

  updateEci() {
    const simulationTimeObj = ServiceLocator.getTimeManager().simulationTimeObj;

    if (simulationTimeObj.getTime() === this.lastUpdateTime) {
      return;
    }

    const eci = Scene.getInstance().earth.getTeme(simulationTimeObj, SolarBody.Sun).position.toArray();

    this.eci = { x: <Kilometers>-eci[0], y: <Kilometers>-eci[1], z: <Kilometers>-eci[2] };

    this.lastUpdateTime = simulationTimeObj.getTime();
  }

  /** Size, light and animation of this frame. Each call moves the random flicker of the size by one step. */
  private frameNumbers_(earthLightDirection: vec3) {
    // Animate the fireball effect by passing time to the shader
    const time = performance.now() * 0.0001;

    let adjustedSize = settingsManager.sizeOfSun;

    // Apply a random factor to the sun size (±0.1% per frame, clamped to ±5% total)
    if (settingsManager.centerBody === SolarBody.Sun && ServiceLocator.getMainCamera().zoomLevel() < 0.4) {
      // No random size changes if we are centered on the sun and zoomed in very close
    } else {
      this.sizeRandomFactor_ += (Math.random() - 0.5) * 0.01;
      this.sizeRandomFactor_ = Math.max(0.85, Math.min(1.15, this.sizeRandomFactor_));
      adjustedSize = settingsManager.isUseSunTexture ? settingsManager.sizeOfSun * 1.5 : settingsManager.sizeOfSun * this.sizeRandomFactor_;
    }

    const sunEci = Scene.getInstance().sun.eci;
    const distanceFromSun = ServiceLocator.getMainCamera().getDistFromEntity([sunEci.x, sunEci.y, sunEci.z]);

    // Increase sun size when far away to keep it visible
    if (distanceFromSun >= 1e9) {
      adjustedSize *= 1.0 + (distanceFromSun - 1e9) / 1e9;
    }

    const isSunCenterBody = settingsManager.centerBody === SolarBody.Sun;

    return {
      size: adjustedSize,
      lightDirection: earthLightDirection as Float32Array,
      time,
      isTexture: Boolean(settingsManager.isUseSunTexture),
      textureBlend: isSunCenterBody ? 0.001 : 0.0,
    };
  }
}
