import { UrlManager } from '@app/app/input/url-manager';
import { vi } from 'vitest';

const BASE = 'http://localhost/';

/**
 * Points UrlManager at a fake location and a recording history sink, so url-manager suites never
 * touch window.location or window.history. `target` may be a full URL, a path, a query ('?a=b')
 * or a hash ('#x'); relative values resolve against http://localhost/.
 * Call resetUrlLocation() in afterEach.
 */
export function setUrlLocation(target = '/') {
  const url = new URL(target, BASE);
  const fake = { search: url.search, hash: url.hash, href: url.href };

  UrlManager.setLocationSource(fake);
  const replaceState = vi.fn((_data: unknown, _unused: string, next?: string | URL | null) => {
    if (next) {
      const written = new URL(String(next), BASE);

      fake.search = written.search;
      fake.hash = written.hash;
      fake.href = written.href;
    }
  });

  UrlManager.setHistorySink({ replaceState });

  return { location: fake, replaceState };
}

export function resetUrlLocation() {
  UrlManager.setLocationSource(null);
  UrlManager.setHistorySink(null);
}
