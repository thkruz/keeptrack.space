import type { BrowserContext } from '@playwright/test';

const AD_AND_ANALYTICS_HOST = /(?:^|\.)(?:googlesyndication\.com|doubleclick\.net|adtrafficquality\.google|adservice\.google\.com|googletagmanager\.com|google-analytics\.com)$/u;

/** True for the hosts that serve the app's Google ads and analytics. */
export const isAdOrAnalyticsUrl = (url: URL): boolean => AD_AND_ANALYTICS_HOST.test(url.hostname.toLowerCase().replace(/\.$/u, ''));

/**
 * Answers Google ad and analytics requests with an empty script. Live ads open sandboxed frames where the tests' own
 * init scripts throw on localStorage, which the console guard counts as app errors. They also request real ads and
 * record test runs as visits.
 */
export async function blockAds(context: BrowserContext): Promise<void> {
  await context.route(isAdOrAnalyticsUrl, (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: '' })
  );
}
