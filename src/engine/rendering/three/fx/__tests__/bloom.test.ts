import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Bloom } from '../bloom';
import type { PictureInput } from '../pass';

const pictureOf = (): PictureInput => ({ texture: new THREE.Texture(), width: 640, height: 360 });
const settings = { gain: 1, gamma: 1, threshold: 1, radius: 1 };

interface Inside {
  exposure_: { node_: { value: THREE.Texture } };
  targets_: THREE.RenderTarget[];
}

describe('Bloom', () => {
  it('never reads its own levels as the exposure, also after the exposure is turned off', () => {
    const bloom = new Bloom();
    const inside = bloom as unknown as Inside;
    const own = inside.targets_.map(({ texture }) => texture);
    const exposure = pictureOf();

    bloom.update({ ...settings, color: pictureOf(), exposure: null });
    const none = inside.exposure_.node_.value;

    expect(own).not.toContain(none);
    bloom.update({ ...settings, color: pictureOf(), exposure });
    expect(inside.exposure_.node_.value).toBe(exposure.texture);
    bloom.update({ ...settings, color: pictureOf(), exposure: null });
    expect(inside.exposure_.node_.value).toBe(none);
  });
});
