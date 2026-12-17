/**
 * What a bundled worker script would look like: it may import the engine maths from `@keeptrack/plugin-api/worker`
 * (never from the main entry, which needs the DOM). Bundle it yourself and pass its same-origin or blob URL to
 * `startPluginWorker`. The plugin in plugin.ts uses a one-line blob instead, to stay a single file.
 */
import { jday } from '@keeptrack/plugin-api/worker';

self.onmessage = (e: MessageEvent<{ date: number }>) => {
  const d = new Date(e.data.date);

  (self as unknown as Worker).postMessage({ jday: jday(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) });
};
(self as unknown as Worker).postMessage('ready');
