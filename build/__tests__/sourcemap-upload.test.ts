import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shouldKeepSourceMaps } from '../lib/sourcemap-policy';
import { SOURCEMAP_TOKEN_VAR, SOURCEMAP_URL_VAR, uploadSourceMaps, uploadSourceMapsFromEnv } from '../lib/sourcemap-upload';

interface Received {
  method: string;
  url: string;
  auth: string | undefined;
  body: string;
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];

    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
  });

describe('sourcemap-upload', () => {
  let root: string;
  let mapsDir: string;
  let server: Server;
  let baseUrl: string;
  let received: Received[];
  let failFirst: number;
  const logs: string[] = [];
  const log = (message: string) => logs.push(message);

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'kt-upload-'));
    mapsDir = join(root, 'dist-maps');
    mkdirSync(join(mapsDir, 'js'), { recursive: true });
    received = [];
    failFirst = 0;
    logs.length = 0;
    server = createServer(async (req, res) => {
      const body = await readBody(req);

      received.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization, body });
      if (failFirst > 0) {
        failFirst--;
        res.statusCode = 503;
      } else {
        res.statusCode = 201;
      }
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  it('PUTs every map under the release version with the bearer token and counts bytes', async () => {
    writeFileSync(join(mapsDir, 'js', 'main.abc123.js.map'), '{"version":3}');
    writeFileSync(join(mapsDir, 'js', '2297.def456.js.map'), '{"version":3,"x":1}');
    mkdirSync(join(mapsDir, 'auth'), { recursive: true });
    writeFileSync(join(mapsDir, 'auth', 'popup.789.js.map'), '{}');

    const result = await uploadSourceMaps({ mapsDir, version: '14.0.0', baseUrl, token: 'secret-token', log });

    expect(result).toEqual({ uploaded: 3, failed: 0, bytes: 13 + 19 + 2 });
    expect(received.map((r) => r.method)).toEqual(['PUT', 'PUT', 'PUT']);
    expect(received.map((r) => r.url).sort()).toEqual([
      '/api/source-maps/14.0.0/2297.def456.js.map',
      '/api/source-maps/14.0.0/auth/popup.789.js.map',
      '/api/source-maps/14.0.0/main.abc123.js.map',
    ]);
    expect(received.every((r) => r.auth === 'Bearer secret-token')).toBe(true);
    expect(received.find((r) => r.url.endsWith('main.abc123.js.map'))?.body).toBe('{"version":3}');
    expect(logs.join('\n')).not.toContain('secret-token');
  });

  it('retries a transient failure and reports a map that keeps failing', async () => {
    writeFileSync(join(mapsDir, 'js', 'main.abc123.js.map'), '{}');
    failFirst = 1;

    const retried = await uploadSourceMaps({ mapsDir, version: '14.0.0', baseUrl, token: 't', log, retryDelayMs: 1 });

    expect(retried).toMatchObject({ uploaded: 1, failed: 0 });

    failFirst = 99;
    const failed = await uploadSourceMaps({ mapsDir, version: '14.0.0', baseUrl, token: 't', log, retryDelayMs: 1 });

    expect(failed).toMatchObject({ uploaded: 0, failed: 1 });
    expect(logs.join('\n')).toMatch(/503/u);
  });

  it('skips with a clear log line and sends nothing when the token is absent', async () => {
    writeFileSync(join(mapsDir, 'js', 'main.abc123.js.map'), '{}');

    const result = await uploadSourceMapsFromEnv({ env: { [SOURCEMAP_URL_VAR]: baseUrl }, mapsDir, version: '14.0.0', log });

    expect(result).toBeNull();
    expect(received).toHaveLength(0);
    expect(logs.join('\n')).toContain(SOURCEMAP_TOKEN_VAR);
    expect(logs.join('\n')).toMatch(/skipp/iu);
  });

  it('uploads from env, never throws on a dead endpoint, and warns when no maps exist', async () => {
    writeFileSync(join(mapsDir, 'js', 'main.abc123.js.map'), '{}');

    const ok = await uploadSourceMapsFromEnv({ env: { [SOURCEMAP_TOKEN_VAR]: 't', [SOURCEMAP_URL_VAR]: baseUrl }, mapsDir, version: '14.0.0', log });

    expect(ok).toMatchObject({ uploaded: 1, failed: 0 });

    const dead = await uploadSourceMapsFromEnv({ env: { [SOURCEMAP_TOKEN_VAR]: 't', [SOURCEMAP_URL_VAR]: 'http://127.0.0.1:1' }, mapsDir, version: '14.0.0', log, retryDelayMs: 1 });

    expect(dead).toMatchObject({ uploaded: 0, failed: 1 });

    const none = await uploadSourceMapsFromEnv({ env: { [SOURCEMAP_TOKEN_VAR]: 't', [SOURCEMAP_URL_VAR]: baseUrl }, mapsDir: join(root, 'nope'), version: '14.0.0', log });

    expect(none).toMatchObject({ uploaded: 0, failed: 0 });
  });

  it('a build with the upload token generates maps without KEEPTRACK_SOURCEMAPS', () => {
    expect(shouldKeepSourceMaps({})).toBe(false);
    expect(shouldKeepSourceMaps({ [SOURCEMAP_TOKEN_VAR]: 't' })).toBe(true);
    expect(shouldKeepSourceMaps({ [SOURCEMAP_TOKEN_VAR]: 't', KEEPTRACK_SOURCEMAPS: '0' })).toBe(false);
  });
});
