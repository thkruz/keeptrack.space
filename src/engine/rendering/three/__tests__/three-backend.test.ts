import { SUPPORTED_THREE_REVISION } from '@app/engine/rendering/three/share-webgpu';
import { isThreeWanted } from '@app/engine/rendering/three/three-backend';
import { GraphicsSettings } from '@app/settings/graphics-settings';
import packageJson from '../../../../../package.json';

afterEach(() => window.history.replaceState(null, '', '/'));

describe('isThreeWanted', () => {
  it.each([
    ['', false, false],
    ['', true, true],
    ['?three=1', false, true],
    ['?three=0', true, false],
    ['?three=other', false, false],
    ['?three=other', true, true],
  ])('address "%s" with setting %s gives %s', (query, setting, expected) => {
    window.history.replaceState(null, '', `/${query}`);

    expect(isThreeWanted(setting)).toBe(expected);
  });

  it('is off by default', () => {
    expect(new GraphicsSettings().isThreeEnabled).toBe(false);
  });
});

it('pins the exact three.js version that the shared canvas was written for', () => {
  expect(packageJson.dependencies.three).toBe(`0.${SUPPORTED_THREE_REVISION}.0`);
  expect(packageJson.devDependencies['@types/three']).toBe(`0.${SUPPORTED_THREE_REVISION}.0`);
});
