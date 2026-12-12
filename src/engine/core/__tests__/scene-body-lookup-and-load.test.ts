import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('Scene.getBodyById', () => {
  let scene: any;

  beforeEach(() => {
    setupStandardEnvironment();
    scene = ServiceLocator.getScene() as unknown as Scene;
  });

  it('returns the Earth and the Sun directly', () => {
    scene.sun = { tag: 'sun' };
    expect(scene.getBodyById(SolarBody.Earth)).toBe(scene.earth);
    expect(scene.getBodyById(SolarBody.Sun)).toBe(scene.sun);
  });

  it.each([
    [SolarBody.Mars, 'planets'],
    [SolarBody.Neptune, 'planets'],
    [SolarBody.Pluto, 'dwarfPlanets'],
    [SolarBody.Charon, 'dwarfPlanets'],
  ])('looks %s up in %s', (id, bucket) => {
    const body = { tag: id };

    scene[bucket] = { ...scene[bucket], [id]: body };
    expect(scene.getBodyById(id)).toBe(body);
  });

  it('looks asteroids up in the asteroid record and gives null when absent', () => {
    const vesta = { tag: 'vesta' };

    scene.asteroids = { [SolarBody.Vesta]: vesta };
    expect(scene.getBodyById(SolarBody.Vesta)).toBe(vesta);
    expect(scene.getBodyById(SolarBody.Juno)).toBeNull();
  });

  it('falls through to moons, then deep-space satellites, then null', () => {
    const moon = { tag: 'moon' };
    const probe = { tag: 'probe' };

    scene.moons = { [SolarBody.Moon]: moon };
    scene.deepSpaceSatellites = { voyager: probe };
    expect(scene.getBodyById(SolarBody.Moon)).toBe(moon);
    expect(scene.getBodyById('voyager' as SolarBody)).toBe(probe);
    expect(scene.getBodyById('nothing-here' as SolarBody)).toBeNull();
  });
});

describe('Scene.loadScene', () => {
  let scene: any;
  let order: string[];
  const stub = (name: string) => ({ init: vi.fn(() => order.push(name)) });

  beforeEach(() => {
    setupStandardEnvironment();
    order = [];
    scene = ServiceLocator.getScene() as unknown as Scene;
    scene.gl_ = { tag: 'gl' };
    scene.earth = stub('earth');
    scene.worldMarkers = stub('worldMarkers');
    scene.countryLabels = stub('countryLabels');
    scene.sun = stub('sun');
    scene.godrays = stub('godrays');
    scene.planets = { mars: stub('planet') };
    scene.dwarfPlanets = { pluto: stub('dwarf') };
    scene.asteroids = { vesta: stub('asteroid') };
    scene.asteroidBelt = stub('belt');
    scene.deepSpaceSatellites = { probe: stub('probe') };
    scene.moons = { moon: stub('moon') };
    scene.searchBox = stub('search');
    scene.skybox = stub('skybox');
    settingsManager.isDisableGodrays = false;
    settingsManager.isDisablePlanets = false;
    settingsManager.isDisableSearchBox = false;
    settingsManager.isDisableSkybox = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('initialises every body in order when nothing is disabled', async () => {
    await scene.loadScene();
    expect(order).toEqual(['earth', 'worldMarkers', 'countryLabels', 'sun', 'godrays', 'planet', 'dwarf', 'asteroid', 'belt', 'probe', 'moon', 'search', 'skybox']);
    expect(scene.planets.mars.init).toHaveBeenCalledWith(scene.gl_);
  });

  it('skips godrays, planets, search box and skybox when disabled but still loads moons', async () => {
    settingsManager.isDisableGodrays = true;
    settingsManager.isDisablePlanets = true;
    settingsManager.isDisableSearchBox = true;
    settingsManager.isDisableSkybox = true;
    await scene.loadScene();
    expect(order).toEqual(['earth', 'worldMarkers', 'countryLabels', 'sun', 'moon']);
    expect(scene.deepSpaceSatellites.probe.init).not.toHaveBeenCalled();
  });

  it('logs an init failure instead of throwing and stops loading', async () => {
    scene.earth.init = vi.fn(() => {
      throw new Error('boom');
    });
    await expect(scene.loadScene()).resolves.toBeUndefined();
    expect(order).toEqual([]);
  });
});
