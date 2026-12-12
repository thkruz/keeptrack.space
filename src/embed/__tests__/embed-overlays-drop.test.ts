import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeepTrackEmbed } from '../embed-api';
import type { EmbedObject, EmbedSensor } from '../embed-types';
import { FakeEngine, GOOD_TLE1, GOOD_TLE2 } from './fake-engine';

const obj = (hostId: string): EmbedObject => ({ hostId, name: `Obj ${hostId}`, tle1: GOOD_TLE1, tle2: GOOD_TLE2 });
const sensor = (hostId: string): EmbedSensor => ({
  hostId,
  name: hostId,
  lat: 0,
  lon: 0,
  altKm: 0,
  minAz: 0,
  maxAz: 360,
  minEl: 0,
  maxEl: 90,
  minRngKm: 0,
  maxRngKm: 3000,
});

function make() {
  const engine = new FakeEngine('scenario');
  const api = new KeepTrackEmbed(engine, { config: {}, readyTarget: new EventTarget() });

  api.start();
  api.upsertObjects([obj('a'), obj('b'), obj('c')]);
  api.upsertSensors([sensor('s1')]);

  return { api, engine };
}

beforeEach(() => {
  vi.stubGlobal('__IS_PRO__', false);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('EmbedOverlays.dropForObjectIds', () => {
  it('drops an overlay whose "to" end is a removed object and keeps unrelated ones', () => {
    const { api, engine } = make();
    const id = api.addOverlay({ type: 'line', from: { sensor: 's1' }, to: { object: { hostId: 'b' } } });
    const keep = api.addOverlay({ type: 'line', from: { object: { hostId: 'a' } }, to: { object: { hostId: 'c' } } });

    expect(engine.lines).toHaveLength(2);
    api.removeObjects(['b']);

    expect(engine.lines).toHaveLength(1);
    api.removeOverlay(keep);
    expect(engine.lines).toHaveLength(0);
    expect(id).not.toBe(keep);
  });

  it('keeps every overlay when the removed object is not an endpoint', () => {
    const { api, engine } = make();

    api.addOverlay({ type: 'line', from: { object: { hostId: 'a' } }, to: { object: { hostId: 'b' } } });
    api.removeObjects(['c']);
    expect(engine.lines).toHaveLength(1);
  });
});
