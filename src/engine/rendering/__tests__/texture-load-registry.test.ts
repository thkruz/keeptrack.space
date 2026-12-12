import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getInjectedFailure, resetTextureLoadRegistry } from '../texture-load-registry';

const setLocation = (search: string, hostname = 'localhost') => {
  vi.stubGlobal('location', { hostname, search });
};

describe('texture-load-registry failure injection', () => {
  beforeEach(() => {
    resetTextureLoadRegistry();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetTextureLoadRegistry();
  });

  it('returns null when no query rule is present', () => {
    setLocation('');
    expect(getInjectedFailure('earth.jpg')).toBeNull();
  });

  it('ignores the rules on a production host', () => {
    setLocation('?debugFailTexture=earth', 'keeptrack.space');
    expect(getInjectedFailure('earth.jpg')).toBeNull();
  });

  it.each(['localhost', '127.0.0.1', '::1', '[::1]', ''])('honors rules on dev host "%s"', (host) => {
    setLocation('?debugFailTexture=earth', host);
    expect(getInjectedFailure('earth.jpg')).toEqual({ status: 503 });
  });

  it('uses the status parameter and counts failures down', () => {
    setLocation('?debugFailTexture=earth&debugFailStatus=404&debugFailCount=2');
    expect(getInjectedFailure('earth.jpg')).toEqual({ status: 404 });
    expect(getInjectedFailure('earth.jpg')).toEqual({ status: 404 });
    expect(getInjectedFailure('earth.jpg')).toBeNull();
  });

  it('never exhausts when no count is given', () => {
    setLocation('?debugFailTexture=earth');
    for (let i = 0; i < 5; i++) {
      expect(getInjectedFailure('earth.jpg')).toEqual({ status: 503 });
    }
  });

  it('supports the network status and comma separated patterns', () => {
    setLocation('?debugFailTexture=moon, sun ,&debugFailStatus=network');
    expect(getInjectedFailure('sun.png')).toEqual({ status: 'network' });
    expect(getInjectedFailure('moon.png')).toEqual({ status: 'network' });
    expect(getInjectedFailure('mars.png')).toBeNull();
  });

  it('rejects a non numeric status', () => {
    setLocation('?debugFailTexture=earth&debugFailStatus=abc');
    expect(getInjectedFailure('earth.jpg')).toBeNull();
  });

  it('treats a zero count as already exhausted', () => {
    setLocation('?debugFailTexture=earth&debugFailCount=0');
    expect(getInjectedFailure('earth.jpg')).toBeNull();
  });

  it('is not dev host when location is undefined', () => {
    vi.stubGlobal('location', undefined);
    expect(getInjectedFailure('earth.jpg')).toBeNull();
  });
});
