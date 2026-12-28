/** Bloom around a bright ball. */
import { Bloom, FullPass, lightTarget, Picture, passUv, type Vec3, type Vec4 } from '@keeptrack/plugin-api/three-fx';
import { positionLocal, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { runExample } from './harness';

runExample(async ({ renderer, width, height }) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
  const target = lightTarget();
  const bloom = new Bloom();
  const shape = new THREE.TorusKnotGeometry(0.8, 0.2, 160, 24);
  const material = new THREE.MeshBasicNodeMaterial();

  target.setSize(width, height);
  target.depthBuffer = true;
  material.colorNode = vec3(5, 1.4, 0.3).mul(positionLocal.y.mul(0.5).add(0.6));
  const knot = new THREE.Mesh(shape, material);

  scene.add(knot);
  camera.position.z = 5;
  const picture = new Picture(target.texture);
  const glow = new Picture(bloom.result.texture);
  const show = new FullPass(vec4((picture.sample(passUv()).rgb as unknown as Vec3).add(glow.sample(passUv()).rgb), 1) as unknown as Vec4);

  return {
    frame(timeS) {
      const color = { texture: target.texture, width, height };

      knot.rotation.set(timeS * 0.3, timeS * 0.5, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      bloom.update({ color, exposure: null, gain: 1, gamma: 1, threshold: 1, radius: 1 });
      bloom.render(renderer);
      picture.show(color);
      glow.show(bloom.result);
      show.draw(renderer, null);
    },
    dispose() {
      bloom.dispose();
      show.dispose();
      target.dispose();
      shape.dispose();
      material.dispose();
    },
  };
});
