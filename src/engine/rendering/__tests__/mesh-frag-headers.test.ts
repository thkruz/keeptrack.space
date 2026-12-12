import { GLSL1, GLSL3 } from '@app/engine/rendering/material';
import { Mesh } from '@app/engine/rendering/mesh';
import { describe, expect, it } from 'vitest';

const frag = (glslVersion: string | undefined, params: Record<string, unknown>, precision = 'highp') => {
  const mesh = Object.create(Mesh.prototype) as Mesh;

  mesh.material = { glslVersion } as never;
  mesh.precision = precision as never;

  return (mesh as unknown as { createShaderHeadersFrag_: (p: unknown) => string }).createShaderHeadersFrag_(params);
};

describe('Mesh.createShaderHeadersFrag_', () => {
  it('emits the GLSL3 version line and every uniform by default', () => {
    const out = frag(GLSL3, {});

    expect(out.startsWith('#version 300 es\nprecision highp float;')).toBe(true);
    expect(out).toContain('uniform mat4 viewMatrix;');
    expect(out).toContain('uniform vec3 cameraPosition;');
    expect(out).toContain('uniform float logDepthBufFC;');
  });

  it('emits the GLSL1 version line', () => {
    expect(frag(GLSL1, {}, 'mediump').startsWith('#version 100\nprecision mediump float;')).toBe(true);
  });

  it('emits no version line for other versions', () => {
    expect(frag(undefined, {}).startsWith('precision highp float;')).toBe(true);
  });

  it('drops each disabled uniform independently', () => {
    const out = frag(GLSL3, { disabledUniforms: { viewMatrix: true } });

    expect(out).not.toContain('viewMatrix');
    expect(out).toContain('cameraPosition');
    expect(out).toContain('logDepthBufFC');

    const out2 = frag(GLSL3, { disabledUniforms: { cameraPosition: true, logDepthBufFC: true } });

    expect(out2).toContain('viewMatrix');
    expect(out2).not.toContain('cameraPosition');
    expect(out2).not.toContain('logDepthBufFC');
  });
});
