import { describe, expect, it } from 'vitest';
import { isAdOrAnalyticsUrl } from './block-ads';

describe('isAdOrAnalyticsUrl', () => {
  it.each([
    'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=x',
    'https://securepubads.g.doubleclick.net/tag/js/gpt.js',
    'https://ep1.adtrafficquality.google/getconfig/sodar?sv=200',
    'https://www.googletagmanager.com/gtag/js?id=x',
  ])('matches %s', (url) => {
    expect(isAdOrAnalyticsUrl(new URL(url))).toBe(true);
  });

  it.each(['http://localhost:5544/', 'https://api.keeptrack.space/v4/sats/brief', 'https://fonts.googleapis.com/css2', 'https://www.google.com/maps', 'https://notdoubleclick.net/a.js'])(
    'leaves %s alone',
    (url) => {
      expect(isAdOrAnalyticsUrl(new URL(url))).toBe(false);
    }
  );
});
