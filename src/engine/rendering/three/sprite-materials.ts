import { abs, attribute, cameraProjectionMatrix, cameraViewMatrix, Discard, Fn, float, length, max, min, select, smoothstep, texture, varying, vec2, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { DepthNodes } from './depth-nodes';
import type { SpriteImage, SpriteStyle } from './sprite-types';

type Vec2Node = THREE.Node<'vec2'>;
type Vec4Node = THREE.Node<'vec4'>;

/** Anchors this far outside the view (1 = its edge) draw nothing. */
const EDGE = 1.2;
/** Outside the picture on every side */
const NOWHERE = vec4(2, 2, 2, 1);

interface ImageEntry {
  texture: THREE.CanvasTexture;
  node: { value: THREE.Texture };
  materials: Map<string, THREE.NodeMaterial>;
}

/** The shaders of all labels and markers. */
export class SpriteMaterials {
  private readonly shapes_ = new Map<string, THREE.NodeMaterial>();
  private readonly images_ = new WeakMap<SpriteImage, ImageEntry>();

  /** @param isFlipped the canvas is stored bottom row first, so y runs the other way in clip space */
  constructor(
    private readonly depth_: DepthNodes,
    private readonly isFlipped_: boolean
  ) {}

  get({ look, depth }: SpriteStyle): THREE.NodeMaterial {
    if (typeof look === 'string') {
      return this.cached_(this.shapes_, `${look}|${depth}`, depth, look === 'glow' ? this.glow_ : this.pin_);
    }
    const entry = this.imageEntry_(look);

    return this.cached_(entry.materials, depth, depth, (uv, tint) => {
      const texel = (entry.node as unknown as { sample(at: Vec2Node): Vec4Node }).sample(uv).toVar();

      Discard(texel.a.lessThan(look.minAlpha));

      return vec4(texel.rgb.mul(tint.rgb), texel.a.mul(tint.a));
    });
  }

  private imageEntry_(image: SpriteImage): ImageEntry {
    let entry = this.images_.get(image);

    if (!entry) {
      const picture = SpriteMaterials.createTexture_(image.canvas);

      entry = { texture: picture, node: texture(picture) as unknown as ImageEntry['node'], materials: new Map() };
      this.images_.set(image, entry);
    } else if (entry.texture.image !== (image.canvas as unknown)) {
      entry.texture.dispose();
      entry.texture = SpriteMaterials.createTexture_(image.canvas);
      entry.node.value = entry.texture;
    }

    return entry;
  }

  private static createTexture_(canvas: OffscreenCanvas): THREE.CanvasTexture {
    const picture = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);

    picture.flipY = false;
    picture.generateMipmaps = false;
    picture.minFilter = THREE.LinearFilter;

    return picture;
  }

  private cached_(cache: Map<string, THREE.NodeMaterial>, key: string, depth: SpriteStyle['depth'], color: (uv: Vec2Node, tint: Vec4Node) => Vec4Node): THREE.NodeMaterial {
    let material = cache.get(key);

    if (!material) {
      material = this.create_(depth, color);
      cache.set(key, material);
    }

    return material;
  }

  private create_(depth: SpriteStyle['depth'], color: (uv: Vec2Node, tint: Vec4Node) => Vec4Node): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();
    const corner = attribute<'vec3'>('position', 'vec3').xy;
    const anchor = attribute<'vec4'>('spriteAnchor', 'vec4');
    const rect = attribute<'vec4'>('spriteRect', 'vec4');
    const uvRect = attribute<'vec4'>('spriteUv', 'vec4');
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(anchor.xyz, 1)).toVar();
    const isHidden = clip.w
      .lessThanEqual(0)
      .or(abs(clip.x).greaterThan(clip.w.mul(EDGE)))
      .or(abs(clip.y).greaterThan(clip.w.mul(EDGE)));
    // The whole view is 2 units wide.
    const offset = rect.xy.add(corner.mul(rect.zw)).mul(vec2(2, this.isFlipped_ ? -2 : 2));

    material.transparent = true;
    material.depthTest = depth !== 'none';
    material.depthWrite = depth === 'write';
    material.depthFunc = THREE.LessEqualDepth;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    // The pixel shader sets the depth. The z here only keeps the near and far planes from cutting the sprite.
    material.vertexNode = select(isHidden, NOWHERE, vec4(clip.xy.add(offset.mul(clip.w)), clip.w.mul(0.5), clip.w));
    material.depthNode = this.depth_.logDepth({ clip: vec4(clip.xyz, max(clip.w.sub(anchor.w), 0.01)) });
    material.fragmentNode = Fn(() => {
      const uv = varying(vec2(uvRect.x.add(uvRect.z.sub(uvRect.x).mul(corner.x)), uvRect.w.add(uvRect.y.sub(uvRect.w).mul(corner.y))));

      return color(uv, varying(attribute<'vec4'>('spriteTint', 'vec4')));
    })();

    return material;
  }

  /** Bright in the middle, fading to nothing at the edge */
  private readonly glow_ = (uv: Vec2Node, tint: Vec4Node): Vec4Node => {
    const glow = float(1)
      .sub(smoothstep(0, 1, length(uv.mul(2).sub(1))))
      .pow(1.6)
      .toVar();

    Discard(glow.lessThan(0.01));

    return vec4(tint.rgb, tint.a.mul(glow));
  };

  /** Map pin with a hole in its head. Its tip is in the middle of the sprite, so it only fills the upper half. */
  private readonly pin_ = (uv: Vec2Node, tint: Vec4Node): Vec4Node => {
    const headY = 0.28;
    const headRadius = 0.2;
    const tipY = 0.5;
    const fromHead = length(uv.sub(vec2(0.5, headY))).toVar();
    const down = uv.y
      .sub(headY)
      .div(tipY - headY)
      .clamp(0, 1);
    const body = max(abs(uv.x.sub(0.5)).sub(float(1).sub(down).mul(headRadius)), max(float(headY).sub(uv.y), uv.y.sub(tipY)));
    const pin = float(1).sub(smoothstep(-0.02, 0.02, min(fromHead.sub(headRadius), body)));
    const alpha = tint.a
      .mul(pin)
      .mul(smoothstep(0.06, 0.09, fromHead))
      .toVar();

    Discard(alpha.lessThan(0.01));

    return vec4(tint.rgb, alpha);
  };
}
