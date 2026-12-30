import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

type Handler = (e: unknown) => void;

const source = fs.readFileSync(path.resolve(__dirname, '../../../public/serviceWorker.js'), 'utf8');

/** Runs the real service worker file in a sandbox with a fake cache and network. */
const loadWorker = (network: (req: Request) => Promise<Response>, seed: Record<string, Response> = {}) => {
  const handlers: Record<string, Handler> = {};
  const store = new Map<string, Response>(Object.entries(seed));
  const keyOf = (r: Request | string) => (typeof r === 'string' ? r : r.url);
  const cache = {
    put: vi.fn(async (r: Request | string, res: Response) => void store.set(keyOf(r), res)),
    delete: vi.fn(async (r: Request | string) => store.delete(keyOf(r))),
  };
  const sandbox: Record<string, unknown> = {
    self: { addEventListener: (type: string, h: Handler) => (handlers[type] = h), location: { origin: 'https://app.example.test' }, clients: undefined },
    caches: { open: async () => cache, match: async (r: Request | string) => store.get(keyOf(r)), keys: async () => [] },
    fetch: network,
    module: { exports: {} },
    Headers,
    Response,
    Request,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Number,
    Date,
  };

  vm.runInNewContext(source, sandbox);

  return { handlers, store, cache };
};

const run = async (handlers: Record<string, Handler>, url: string) => {
  let answer: Promise<Response> | undefined;

  handlers.fetch({ request: new Request(url), respondWith: (p: Promise<Response>) => (answer = p), waitUntil: () => undefined });
  const res = await answer;

  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
  }

  return res as Response;
};

const html = () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const js = () => new Response('self.x=1', { status: 200, headers: { 'Content-Type': 'text/javascript' } });
const base = 'https://app.example.test';

describe('service worker asset caching', () => {
  it('does not store HTML answered for a script URL and does not hand it to the page', async () => {
    const { handlers, store } = loadWorker(async () => html());
    const res = await run(handlers, `${base}/js/1533.abc.js`);

    expect(store.has(`${base}/js/1533.abc.js`)).toBe(false);
    expect(res.status).toBe(404);
  });

  it('stores a genuine script with a JavaScript content type', async () => {
    const { handlers, store } = loadWorker(async () => js());

    await run(handlers, `${base}/js/main.abc.js`);
    expect(store.has(`${base}/js/main.abc.js`)).toBe(true);
  });

  it('does not store a 404 or a style sheet served as HTML', async () => {
    const { handlers, store } = loadWorker(async (req) =>
      req.url.endsWith('.css') ? html() : new Response('no', { status: 404, headers: { 'Content-Type': 'text/javascript' } })
    );

    await run(handlers, `${base}/js/gone.abc.js`);
    await run(handlers, `${base}/css/app.css`);
    expect(store.size).toBe(0);
  });

  it('stores a style sheet only with text/css', async () => {
    const { handlers, store } = loadWorker(async () => new Response('a{}', { headers: { 'Content-Type': 'text/css' } }));

    await run(handlers, `${base}/css/app.css`);
    expect(store.has(`${base}/css/app.css`)).toBe(true);
  });

  it('does not store HTML under a wasm URL, and stores real wasm', async () => {
    const bad = loadWorker(async () => html());

    await run(bad.handlers, `${base}/wasm/x.wasm`);
    expect(bad.store.size).toBe(0);
    const good = loadWorker(async () => new Response(new Uint8Array([0, 97, 115, 109]), { headers: { 'Content-Type': 'application/wasm' } }));

    await run(good.handlers, `${base}/wasm/x.wasm`);
    expect(good.store.has(`${base}/wasm/x.wasm`)).toBe(true);
  });

  it('keeps serving a good cached copy when the network answers HTML, and ignores a poisoned cached copy', async () => {
    const good = loadWorker(async () => html(), { [`${base}/js/a.js`]: js() });

    expect((await run(good.handlers, `${base}/js/a.js`)).headers.get('Content-Type')).toBe('text/javascript');
    expect(good.store.get(`${base}/js/a.js`)?.headers.get('Content-Type')).toBe('text/javascript');

    const poisoned = loadWorker(async () => js(), { [`${base}/js/b.js`]: html() });
    const res = await run(poisoned.handlers, `${base}/js/b.js`);

    expect(res.headers.get('Content-Type')).toBe('text/javascript');
    expect(poisoned.store.get(`${base}/js/b.js`)?.headers.get('Content-Type')).toBe('text/javascript');
  });

  it('leaves other data requests alone (JSON, images)', async () => {
    const { handlers, store } = loadWorker(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }));

    await run(handlers, `${base}/data/x.json`);
    expect(store.has(`${base}/data/x.json`)).toBe(true);
  });

  it('serves the newest unhashed file when online, not the cached copy, and refreshes the cache', async () => {
    const fresh = new Response('self.v=2', { headers: { 'Content-Type': 'text/javascript' } });
    const { handlers, store } = loadWorker(async () => fresh.clone(), { [`${base}/js/worker.js`]: new Response('self.v=1', { headers: { 'Content-Type': 'text/javascript' } }) });

    expect(await (await run(handlers, `${base}/js/worker.js`)).text()).toBe('self.v=2');
    expect(await store.get(`${base}/js/worker.js`)?.text()).toBe('self.v=2');
  });

  it('asks the network to revalidate the shell and unhashed files (no HTTP-cache staleness)', async () => {
    const inits: unknown[] = [];
    const { handlers } = loadWorker((async (_req: Request, init?: unknown) => {
      inits.push(init);

      return js();
    }) as (req: Request) => Promise<Response>);

    await run(handlers, `${base}/js/worker.js`);
    expect(inits).toEqual([expect.objectContaining({ cache: 'no-cache' })]);
  });

  it('falls back to the cached unhashed file when the network fails', async () => {
    const { handlers } = loadWorker(
      async () => {
        throw new Error('offline');
      },
      { [`${base}/js/worker.js`]: js() }
    );

    expect((await run(handlers, `${base}/js/worker.js`)).status).toBe(200);
  });

  it('keeps a content-hashed chunk cache-first (no network call when cached)', async () => {
    const network = vi.fn(async () => js());
    const { handlers } = loadWorker(network, { [`${base}/js/main.0123abcd4567.js`]: js() });

    expect((await run(handlers, `${base}/js/main.0123abcd4567.js`)).status).toBe(200);
    expect(network).not.toHaveBeenCalled();
  });

  it('leaves the Craftworks page alone, so it never replaces KeepTrack offline', async () => {
    const { handlers, store } = loadWorker(async () => html());
    const open = async (url: string) => {
      const respondWith = vi.fn();

      // A Request made here cannot have the navigate mode.
      handlers.fetch({ request: { url, method: 'GET', mode: 'navigate', headers: new Headers() }, respondWith, waitUntil: () => undefined });
      await respondWith.mock.calls[0]?.[0];
      for (let i = 0; i < 30; i++) {
        await Promise.resolve();
      }

      return respondWith.mock.calls.length;
    };

    expect(await open(`${base}/craftworks/?game`)).toBe(0);
    expect(store.size).toBe(0);
    expect(await open(`${base}/`)).toBe(1);
    expect(store.has('/')).toBe(true);
  });
});
