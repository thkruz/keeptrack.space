import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/** #346: a spelled-out "topocentric" in the Dec label wrapped the row in German and French. */
describe('sensor info box RA and Dec labels (#346)', () => {
  const dir = resolve(__dirname, '../locales');

  it.each(readdirSync(dir).filter((f) => f.endsWith('.src.json')))('%s writes the Dec frame the same short way as RA', (file) => {
    const { labels } = JSON.parse(readFileSync(resolve(dir, file), 'utf8')).plugins.SatInfoBoxSensor;
    const frame = (label: string) => label.slice(label.indexOf('('));

    expect(frame(labels.dec)).toBe(frame(labels.ra));
  });
});
