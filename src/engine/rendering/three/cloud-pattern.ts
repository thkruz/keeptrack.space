import { CLOUD_EVOLUTION } from '@app/engine/rendering/draw-manager/cloud-evolution';
import { dot, Fn, float, floor, fract, mix, uniform, uniformTexture, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { directionOfUv } from './earth-nodes';
import { FullPass, passUv } from './fx/pass';
import type { Float, PictureNode, Vec3, Vec4 } from './scenery-params';
import type { SceneryValue } from './scenery-types';

/** Same as `ceHash` in cloud-evolution.ts, where the cloud functions are explained. */
const cloudHash = Fn(([p]: [Vec3]) => {
  const q = fract(p.mul(0.1031)).toVar();

  q.addAssign(dot(q, q.zyx.add(31.32)));

  return fract(q.x.add(q.y).mul(q.z));
}).setLayout({ name: 'cloudHash', type: 'float', inputs: [{ name: 'p', type: 'vec3' }] }) as unknown as (p: Vec3) => Float;

const cloudNoise = Fn(([p]: [Vec3]) => {
  const i = floor(p).toVar();
  const f = p.sub(i).toVar();
  const u = f.mul(f).mul(f.mul(-2).add(3)).toVar();
  const corner = (x: number, y: number, z: number) => cloudHash(i.add(vec3(x, y, z)) as unknown as Vec3);
  const row = (y: number, z: number) => mix(corner(0, y, z), corner(1, y, z), u.x);

  return mix(mix(row(0, 0), row(1, 0), u.y), mix(row(0, 1), row(1, 1), u.y), u.z);
}).setLayout({ name: 'cloudNoise', type: 'float', inputs: [{ name: 'p', type: 'vec3' }] }) as unknown as (p: Vec3) => Float;

const holeField = (dir: Vec3, offset: Vec3): Float =>
  cloudNoise(dir.mul(CLOUD_EVOLUTION.freq1).add(offset))
    .mul(1 - CLOUD_EVOLUTION.w2)
    .add(cloudNoise(dir.mul(CLOUD_EVOLUTION.freq2).add(offset.yzx) as unknown as Vec3).mul(CLOUD_EVOLUTION.w2));

const stormField = (dir: Vec3, offset: Vec3): Float => cloudNoise(dir.mul(CLOUD_EVOLUTION.stormFreq).add(offset));

const detailField = (dir: Vec3): Float => {
  const f = CLOUD_EVOLUTION.synthFreq;

  return cloudNoise(dir.mul(f).add(vec3(11.3, 7.1, 3.7)))
    .mul(0.5)
    .add(cloudNoise(dir.mul(2 * f).add(vec3(5.9, 13.4, 1.3))).mul(0.3))
    .add(cloudNoise(dir.mul(4 * f).add(vec3(2.2, 4.8, 9.6))).mul(0.2));
};

/** A map of the whole Earth. At least 3 texels for each cell of the finest noise in it, about 20 km at `width` 2048. */
const map = (width: number, format: THREE.PixelFormat): THREE.RenderTarget => {
  const made = new THREE.RenderTarget(width, width / 2, { type: THREE.HalfFloatType, format, depthBuffer: false, generateMipmaps: false });

  made.texture.wrapS = THREE.RepeatWrapping;

  return made;
};

const OFFSETS = ['cloudHoles0', 'cloudHoles1', 'cloudStorms0', 'cloudStorms1'] as const;

/**
 * The noise that opens and closes holes in the clouds, as maps of the Earth. Worked out for each pixel of each frame, it
 * took a third of the time that a phone needs for a picture (Pro #1027). It only changes when a hole or storm period
 * ends, after 18 hours or 2.5 days of simulated time; how far one period has faded into the next is left to the reader.
 */
export class CloudPattern {
  private readonly periods_ = map(1024, THREE.RGBAFormat);
  private readonly fixed_ = map(2048, THREE.RedFormat);
  private readonly offsets_ = OFFSETS.map(() => uniform(new THREE.Vector3()));
  /** The offsets in the map. NaN: none yet. */
  private readonly drawn_ = new Float64Array(OFFSETS.length * 3).fill(Number.NaN);
  private isFixedDrawn_ = false;
  private readonly periodPass_: FullPass;
  private readonly fixedPass_: FullPass;

  /** Holes of this period and the next one, storms of this period and the next one */
  readonly periods = uniformTexture(this.periods_.texture) as unknown as PictureNode;
  /** Detail for the edges of the holes. Never changes. */
  readonly detail = uniformTexture(this.fixed_.texture) as unknown as PictureNode;

  constructor() {
    const [holes0, holes1, storms0, storms1] = this.offsets_ as unknown as Vec3[];

    this.periodPass_ = new FullPass(
      Fn(() => {
        const dir = directionOfUv(passUv()).toVar();

        return vec4(holeField(dir, holes0), holeField(dir, holes1), stormField(dir, storms0), stormField(dir, storms1));
      })() as unknown as Vec4
    );
    this.fixedPass_ = new FullPass(Fn(() => vec4(detailField(directionOfUv(passUv()).toVar()), 0, 0, float(1)))() as unknown as Vec4);
  }

  /** True when {@link draw} has something to do for these values (`cloudEvolutionValues`). */
  isStale(values: Record<string, SceneryValue>): boolean {
    if ((values.cloudCut as number[])[0] <= 0) {
      return false;
    }

    return !this.isFixedDrawn_ || OFFSETS.some((name, i) => [0, 1, 2].some((axis) => this.drawn_[i * 3 + axis] !== (values[name] as number[])[axis]));
  }

  draw(renderer: THREE.WebGPURenderer, values: Record<string, SceneryValue>): void {
    if (!this.isFixedDrawn_) {
      this.fixedPass_.draw(renderer, this.fixed_);
      this.isFixedDrawn_ = true;
    }
    OFFSETS.forEach((name, i) => {
      const offset = values[name] as number[];

      this.offsets_[i].value.set(offset[0], offset[1], offset[2]);
      this.drawn_.set(offset.slice(0, 3), i * 3);
    });
    this.periodPass_.draw(renderer, this.periods_);
  }
}
