import { Earth } from '@app/engine/rendering/draw-manager/earth';

describe('Earth.setCoverageOverlay', () => {
  const tex = {} as WebGLTexture;

  it('enables the overlay when a texture is supplied and keeps the default opacity', () => {
    const earth = new Earth();

    earth.setCoverageOverlay(tex, true);

    expect(earth.coverageTexture).toBe(tex);
    expect(earth.isDrawCoverageOverlay).toBe(true);
    expect(earth.coverageOverlayOpacity).toBe(0.6);
  });

  it('stays off when enabled without a texture', () => {
    const earth = new Earth();

    earth.setCoverageOverlay(null, true);

    expect(earth.coverageTexture).toBeNull();
    expect(earth.isDrawCoverageOverlay).toBe(false);
  });

  it('turns off when disabled and still stores the texture', () => {
    const earth = new Earth();

    earth.setCoverageOverlay(tex, true);
    earth.setCoverageOverlay(tex, false);

    expect(earth.isDrawCoverageOverlay).toBe(false);
    expect(earth.coverageTexture).toBe(tex);
  });

  it('applies a numeric opacity, including zero, and ignores an omitted one', () => {
    const earth = new Earth();

    earth.setCoverageOverlay(tex, true, 0.25);
    expect(earth.coverageOverlayOpacity).toBe(0.25);

    earth.setCoverageOverlay(tex, true, 0);
    expect(earth.coverageOverlayOpacity).toBe(0);

    earth.setCoverageOverlay(tex, true);
    expect(earth.coverageOverlayOpacity).toBe(0);
  });
});
