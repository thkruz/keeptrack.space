import { SplashScreen } from '@app/app/ui/splash-screen';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SplashScreen pictures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="loading-screen"></div>';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    settingsManager.splashScreenList = null;
    document.body.innerHTML = '';
  });

  const shown = (width: number, height: number, only: string[]): string => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    settingsManager.splashScreenList = only;
    // The last picture of the list, so a wrong one that was kept shows.
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    SplashScreen.loadImages();

    return document.getElementById('loading-screen')!.style.backgroundImage;
  };

  it('shows the wide picture on a wide screen', () => {
    expect(shown(1920, 1080, ['starship-launch'])).toContain('starship-launch.jpg');
  });

  it('shows the phone picture on a tall screen', () => {
    expect(shown(390, 844, ['starship-launch'])).toContain('starship-launch-phone.jpg');
  });

  it('has the Soyuz picture in both forms', () => {
    expect(shown(1920, 1080, ['soyuz-dawn'])).toContain('soyuz-dawn.jpg');
    expect(shown(390, 844, ['soyuz-dawn'])).toContain('soyuz-dawn-phone.jpg');
  });

  it('shows a picture without a phone form on both', () => {
    expect(shown(390, 844, ['moon'])).toContain('moon.jpg');
    expect(shown(1920, 1080, ['moon'])).toContain('moon.jpg');
  });
});
