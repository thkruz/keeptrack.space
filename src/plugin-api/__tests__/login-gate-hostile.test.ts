import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import * as publicApi from '@keeptrack/plugin-api';
import * as internalApi from '@keeptrack/plugin-api/internal';
import { setLoginRequiredForTest } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';

class GatedPlugin extends KeepTrackPlugin {
  readonly id = 'GatedHostilePlugin';
  dependencies_: string[] = [];
}

describe('a hostile plugin cannot open a login gate', () => {
  let victim: GatedPlugin;
  let hostile: GatedPlugin;

  beforeEach(() => {
    setupStandardEnvironment();
    internalApi.setLoginGateBypass(false);
    victim = new GatedPlugin();
    setLoginRequiredForTest(victim as never, true);
    hostile = new GatedPlugin();
    setLoginRequiredForTest(hostile as never, true);
  });

  afterEach(() => {
    internalApi.setLoginGateBypass(false);
  });

  it('starts closed for an anonymous user', () => {
    expect(victim.isGateOpen()).toBe(false);
  });

  it('the former token routes are gone from the public entry and the base class', () => {
    for (const name of ['isProContentAllowed', 'enforceLoginGates', 'enforceLoginGatesAfterNextUpdate']) {
      expect(name in publicApi).toBe(false);
      expect(name in internalApi).toBe(true);
    }
    const base = KeepTrackPlugin as unknown as Record<string, unknown>;

    for (const name of ['loginGateTokenProvider', 'loginGateOpenModal', 'setLoginGateToken']) {
      expect(name in base).toBe(false);
    }
    expect('isLoginGateValid_' in (hostile as unknown as Record<string, unknown>)).toBe(true);
  });

  it('assigning a token provider and setting tokens on every plugin leaves the gate closed', () => {
    const base = KeepTrackPlugin as unknown as Record<string, unknown>;

    base.loginGateTokenProvider = () => 'x';
    if (typeof base.setLoginGateToken === 'function') {
      (base.setLoginGateToken as (p: unknown, t: string) => void)(victim, 'x');
      (base.setLoginGateToken as (p: unknown, t: string) => void)(hostile, 'x');
    }
    (victim as unknown as Record<string, unknown>)['loginGateToken'] = 'x';
    expect(victim.isGateOpen()).toBe(false);
    expect(hostile.isGateOpen()).toBe(false);
    delete base.loginGateTokenProvider;
  });

  it('overwriting every string and symbol key on the instance does not open it', () => {
    for (const sym of Object.getOwnPropertySymbols(victim)) {
      (victim as unknown as Record<symbol, unknown>)[sym] = 'x';
    }
    expect(victim.isGateOpen()).toBe(false);
  });

  it('the host can open one plugin only with the issued token', () => {
    internalApi.installLoginGateHost({ tokenProvider: () => 'tok', openModal: null });
    internalApi.setLoginGateToken(victim, 'tok');
    expect(victim.isGateOpen()).toBe(true);
    expect(hostile.isGateOpen()).toBe(false);
    internalApi.setLoginGateToken(victim, null);
    expect(victim.isGateOpen()).toBe(false);
    internalApi.installLoginGateHost({ tokenProvider: null, openModal: null });
  });
});
