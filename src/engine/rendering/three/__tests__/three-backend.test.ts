import { SUPPORTED_THREE_REVISION } from '@app/engine/rendering/three/share-webgpu';
import { createThreeHost } from '@app/engine/rendering/three/three-backend';
import packageJson from '../../../../../package.json';

it('propagates host failures so the caller can retry on another backend', async () => {
  vi.doMock('../three-host', () => ({ ThreeHost: { create: () => Promise.reject(new Error('shader failed')) } }));
  try {
    await expect(createThreeHost(global.mocks.glMock as WebGL2RenderingContext, vi.fn())).rejects.toThrow('shader failed');
  } finally {
    vi.doUnmock('../three-host');
  }
});

it('pins the exact three.js version that the shared canvas was written for', () => {
  expect(packageJson.dependencies.three).toBe(`0.${SUPPORTED_THREE_REVISION}.0`);
  expect(packageJson.devDependencies['@types/three']).toBe(`0.${SUPPORTED_THREE_REVISION}.0`);
});
