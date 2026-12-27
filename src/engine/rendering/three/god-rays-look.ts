/** Connects the god rays effect of fx/god-rays to KeepTrack, and holds the two looks of the Sun. */
import { attribute, cameraProjectionMatrix, Fn, modelNormalMatrix, modelViewMatrix, uv, varying, vec2, vec4 } from 'three/tsl';
import type { SunEffectInput } from '../draw-manager/sun';
import { DepthNodes, keepInDepthRange } from './depth-nodes';
import type { EffectMaker, EffectTools } from './effect-types';
import type { PreparePass, ThreeEffect } from './fx/effect';
import { godRaysColor } from './fx/god-rays/composite';
import { GodRaysEffect, type GodRaysInput } from './fx/god-rays/god-rays-effect';
import { sunDiscColor } from './fx/god-rays/sun-disc';
import type { SceneryLookMaker } from './scenery-looks';
import type { Vec4 } from './scenery-params';

export class SunRaysEffect implements ThreeEffect<SunEffectInput> {
  readonly rays = new GodRaysEffect();

  private readonly depth_: DepthNodes;

  constructor(private readonly tools_: EffectTools) {
    this.depth_ = new DepthNodes(tools_.isWebGpu);
  }

  update({ sun, projection, ...input }: SunEffectInput): void {
    const flattened = Array.from(projection) as number[];

    this.depth_.update(false, flattened[15] === 1);
    keepInDepthRange(flattened);
    this.rays.update({
      ...input,
      projection: flattened,
      sun: { ...sun, picture: this.tools_.picture(sun.picture) },
      depthNode: (clip) => this.depth_.logDepth({ clip }),
    } satisfies GodRaysInput);
  }

  prepare(pass: PreparePass): Promise<void> {
    return this.rays.prepare(pass);
  }

  render(...args: Parameters<GodRaysEffect['render']>): void {
    this.rays.render(...args);
  }

  dispose(): void {
    this.rays.dispose();
  }
}

export const sunRaysEffect: EffectMaker<SunEffectInput> = (tools) => new SunRaysEffect(tools);

/** The Sun without rays. Values: size, lightDirection, textureBlend, time, isTexture. Same look as sun.ts. */
export const sunDiscLook: SceneryLookMaker = (p) => {
  const clip = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(attribute('position', 'vec3').mul(p.float('size')), 1)) as unknown as Vec4;
  const color = sunDiscColor({
    picture: p.picture('sun').sample(uv()).rgb,
    uv: uv(),
    normal: varying(modelNormalMatrix.mul(attribute('normal', 'vec3'))),
    lightDirection: p.vec3('lightDirection'),
    textureBlend: p.float('textureBlend'),
    time: p.float('time'),
    isTexture: p.float('isTexture'),
  });

  return { blend: 'solid', isDepthWritten: true, clip, color: color as unknown as Vec4 };
};

/** Full view: the Sun with its rays. Values: sunPosition, resolution, sunRadius, hdrBoost. Same look as godrays.ts. */
export const sunRaysLook: SceneryLookMaker = (p) => {
  const { geometry, clip, ndc } = p.fullView();
  const at = varying(ndc);
  const color = Fn(() => {
    const place = at.mul(0.5).add(vec2(0.5)).toVar();
    const pixel = place.mul(p.pictureSize).floor().add(0.5);

    return godRaysColor({
      picture: p.effect<SunRaysEffect>().rays.target.texture,
      uv: place as never,
      pixel: pixel as never,
      sunPosition: p.vec2('sunPosition'),
      resolution: p.vec2('resolution'),
      sunRadius: p.float('sunRadius'),
      hdrBoost: p.float('hdrBoost'),
    });
  })();

  return { blend: 'solid', isDepthTested: false, geometry, clip, color: color as unknown as Vec4 };
};
