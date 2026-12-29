import { GraphicsSettings } from '../graphics-settings';

it('leaves the day/night line and sun marker off for a fresh flat map', () => {
  expect(new GraphicsSettings().isDrawFlatMapTerminator).toBe(false);
});
