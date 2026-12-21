import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { setTimeout as sleep_ } from 'node:timers/promises';
import { request as httpsRequest } from 'node:https';
import { join, relative, sep } from 'node:path';
import { ConsoleStyles, logWithStyle } from './build-error';

/** Secret on the build host. When set, a production build generates maps and uploads them to the telemetry service. */
export const SOURCEMAP_TOKEN_VAR = 'KEEPTRACK_SOURCEMAP_TOKEN';
/** Optional override of the telemetry origin (tests, staging). */
export const SOURCEMAP_URL_VAR = 'KEEPTRACK_SOURCEMAP_URL';
export const DEFAULT_SOURCEMAP_URL = 'https://telemetry.keeptrack.space';

const CONCURRENCY = 6;
const ATTEMPTS = 3;

export interface UploadResult {
  uploaded: number;
  failed: number;
  bytes: number;
}

export interface UploadOptions {
  mapsDir: string;
  /** Release version the telemetry service matches on (reported as app_version). */
  version: string;
  baseUrl: string;
  token: string;
  log?: (message: string, style?: ConsoleStyles) => void;
  retryDelayMs?: number;
}

const defaultLog = (message: string, style: ConsoleStyles = ConsoleStyles.INFO) => logWithStyle(message, style);

function* walkMaps_(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);

    if (statSync(full).isDirectory()) {
      yield* walkMaps_(full);
    } else if (name.endsWith('.map')) {
      yield full;
    }
  }
}

/** PUT with node's http client, not global fetch, so the build tool does not depend on a browser-style global. Resolves with the status code. */
function put_(url: string, token: string, body: Buffer): Promise<number> {
  return new Promise((resolve, reject) => {
    const doRequest = url.startsWith('https:') ? httpsRequest : httpRequest;
    const req = doRequest(url, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': body.length } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });

    req.setTimeout(30_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}


/**
 * Uploads every `.map` under `mapsDir` as `PUT {baseUrl}/api/source-maps/{version}/{path relative to the maps dir, js/ stripped}`.
 * The file name carries the bundle content hash, so a reported frame URL
 * (`/js/main.<hash>.js`) maps to `{version}/main.<hash>.js.map`. Never throws:
 * failures are counted and logged so a telemetry outage cannot block a deploy.
 */
export async function uploadSourceMaps(options: UploadOptions): Promise<UploadResult> {
  const { mapsDir, version, baseUrl, token, retryDelayMs = 500 } = options;
  const log = options.log ?? defaultLog;
  const files = [...walkMaps_(mapsDir)];
  const result: UploadResult = { uploaded: 0, failed: 0, bytes: 0 };
  let next = 0;

  const putOne_ = async (file: string) => {
    // Bundles under js/ are keyed by bare file name (the telemetry convention); other maps keep their folder (auth/...).
    const name = relative(mapsDir, file).split(sep).join('/').replace(/^js\//u, '');
    const url = `${baseUrl.replace(/\/+$/u, '')}/api/source-maps/${encodeURIComponent(version)}/${name.split('/').map(encodeURIComponent).join('/')}`;
    const body = readFileSync(file);
    let lastError = '';

    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const status = await put_(url, token, body);

        if (status >= 200 && status < 300) {
          result.uploaded++;
          result.bytes += body.length;

          return;
        }
        lastError = `HTTP ${status}`;
      } catch (error) {
        lastError = (error as Error).message;
      }
      if (attempt < ATTEMPTS) {
        await sleep_(retryDelayMs * attempt);
      }
    }
    result.failed++;
    log(`Source map upload FAILED for ${name}: ${lastError}`, ConsoleStyles.ERROR);
  };

  const worker_ = async () => {
    while (next < files.length) {
      await putOne_(files[next++]);
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker_));

  return result;
}

/**
 * Build-step entry. Returns null (and logs why) when no token is set, so local,
 * fork and OSS builds do nothing. Logs loudly on any failure but never throws.
 */
export async function uploadSourceMapsFromEnv(args: {
  env?: NodeJS.ProcessEnv;
  mapsDir: string;
  version: string;
  log?: (message: string, style?: ConsoleStyles) => void;
  retryDelayMs?: number;
}): Promise<UploadResult | null> {
  const env = args.env ?? process.env;
  const log = args.log ?? defaultLog;
  const token = env[SOURCEMAP_TOKEN_VAR];

  if (!token) {
    log(`Source map upload skipped: ${SOURCEMAP_TOKEN_VAR} is not set. Maps stay local; error reports from this build cannot be symbolicated.`, ConsoleStyles.WARNING);

    return null;
  }
  if (!existsSync(args.mapsDir)) {
    log(`Source map upload: no maps found in ${args.mapsDir}; nothing uploaded. Error reports from this build cannot be symbolicated.`, ConsoleStyles.ERROR);

    return { uploaded: 0, failed: 0, bytes: 0 };
  }

  const baseUrl = env[SOURCEMAP_URL_VAR] || DEFAULT_SOURCEMAP_URL;
  const result = await uploadSourceMaps({ mapsDir: args.mapsDir, version: args.version, baseUrl, token, log, retryDelayMs: args.retryDelayMs });

  if (result.failed > 0 || result.uploaded === 0) {
    log(`SOURCE MAP UPLOAD INCOMPLETE for v${args.version}: ${result.uploaded} uploaded, ${result.failed} failed. Error reports from this build may not be symbolicated. The deploy continues.`, ConsoleStyles.ERROR);
  } else {
    log(`Uploaded ${result.uploaded} source map(s) (${result.bytes} bytes) for v${args.version} to ${baseUrl}`, ConsoleStyles.SUCCESS);
  }

  return result;
}
