/** Workers need geodetic coordinates without importing the browser error manager. */
describe('wgs84-ellipsoid import path', () => {
  afterEach(() => {
    vi.doUnmock('@app/engine/utils/errorManager');
    vi.resetModules();
  });

  it('loads without importing the error manager', async () => {
    vi.resetModules();
    vi.doMock('@app/engine/utils/errorManager', () => {
      throw new Error('wgs84-ellipsoid must stay worker safe: it imported the error manager');
    });

    const chunk = await import('@app/engine/rendering/shaders/wgs84-ellipsoid');

    expect(chunk.geodeticLatitudeRad(6378.137, 0, 0)).toBe(0);
  });
});
