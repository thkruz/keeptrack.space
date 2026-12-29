import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Check application sources, including the optional Pro checkout. Exclude historical experiments and bundled assets.
const excluded = new Set(['.git', 'node_modules', 'public', 'docs', 'scripts', '__tests__', '__mocks__', 'tests', 'kruczek-space']);
const legacy =
  /\.(?:drawArrays\w*|drawElements\w*|createShader|shaderSource|bindFramebuffer|texImage[23]D|vertexAttribPointer)\s*\(|\b(?:RawShaderMaterial|ShaderMaterial|glslFn|gl_Position|gl_FragColor)\b|#version 300 es/u;

function* sources(root: string): Generator<string> {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (excluded.has(entry.name)) {
      continue;
    }
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      yield* sources(path);
    } else if (entry.isFile() && !/\.(?:test|spec|d)\./u.test(entry.name) && /\.(?:[cm]?[jt]sx?|glsl|frag|vert)$/u.test(entry.name)) {
      yield path;
    }
  }
}

describe('Three.js rendering boundary', () => {
  it.each(['gl.drawElements(', 'new THREE.ShaderMaterial(', 'gl_Position = p'])('detects %s', (code) => {
    expect(code).toMatch(legacy);
  });

  it('keeps raw draws and GLSL out of runtime code', () => {
    const paths = [...sources('src'), 'scripts/mesh-viewer/viewer.js'];
    expect(paths).toContain(join('src', 'engine', 'rendering', 'three', 'three-host.ts'));
    const violations = paths.filter((path) => {
      const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
      return /\.(?:glsl|frag|vert)$/u.test(path) || legacy.test(code);
    });
    expect(violations).toEqual([]);
  });
});
