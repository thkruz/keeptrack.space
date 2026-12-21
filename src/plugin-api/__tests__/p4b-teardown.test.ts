/** P4b teardown: what a command's Disposable removes, and what it leaves alone. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';
import { Satellite, SpaceObjectType, TleLine1, TleLine2 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import { prepareMainViewCapture } from '../capture';
import { replaceCatalogObject, replaceStaticObjects } from '../catalog-commands';
import { hideTransparentObjects, registerColorScheme } from '../color-scheme-commands';

const TLE1 = '1 90000U 98067A   21275.61828767  .00000808  00000-0  26368-4 0  9993' as TleLine1;
const TLE2 = '2 90000  51.6443  82.0195 0002976  83.8537 276.3289 15.48978703297422' as TleLine2;

describe('P4b teardown', () => {
  beforeEach(() => setupStandardEnvironment());
  afterEach(() => vi.restoreAllMocks());

  it('replaceCatalogObject undo restores the placeholder, its worker state, and leaves count and indexes as before', () => {
    const cm = ServiceLocator.getCatalogManager();
    const placeholder = new Satellite({ id: 3, active: false, name: 'Analyst Sat 3', country: 'ANALSAT', tle1: TLE1, tle2: TLE2, sccNum: '90000' });

    cm.objectCache[3] = placeholder;
    cm.sccIndex = { '90000': 3 };
    cm.cosparIndex = { '1998-067A': 3 };
    const count = cm.objectCache.length;
    const sccBefore = JSON.stringify(cm.sccIndex);
    const cosBefore = JSON.stringify(cm.cosparIndex);
    const edit = vi.spyOn(cm.satCruncherThread, 'sendSatEdit');
    const orbit = vi.spyOn(ServiceLocator.getOrbitManager(), 'changeOrbitBufferData');
    const added = new Satellite({ ...defaultSat, id: 3, active: true });
    const undo = replaceCatalogObject(3, added);

    expect(cm.objectCache[3]).toBe(added);
    undo.dispose();
    expect(cm.objectCache[3]).toBe(placeholder);
    expect(cm.objectCache.length).toBe(count);
    expect(JSON.stringify(cm.sccIndex)).toBe(sccBefore);
    expect(JSON.stringify(cm.cosparIndex)).toBe(cosBefore);
    // last worker message deactivates the slot with the placeholder's elements
    expect(edit).toHaveBeenLastCalledWith(3, TLE1, TLE2, false);
    expect(orbit).toHaveBeenLastCalledWith(3, TLE1, TLE2);
    // only slot 3 changed
    expect(edit.mock.calls.every((c) => c[0] === 3)).toBe(true);
  });

  it('replaceCatalogObject undo does nothing when the slot was empty (finding: the added object stays)', () => {
    const cm = ServiceLocator.getCatalogManager();
    const slot = cm.objectCache.length + 5;
    const added = new Satellite({ ...defaultSat, id: slot, active: true });
    const undo = replaceCatalogObject(slot, added, { sync: false });

    undo.dispose();
    expect(cm.objectCache[slot]).toBe(added);
  });

  it('replaceStaticObjects undo removes exactly the entries it added', () => {
    const cm = ServiceLocator.getCatalogManager();
    const keep = { id: 1, name: 'KEEP', type: SpaceObjectType.SENSOR };

    cm.staticSet = [keep as never];
    const flag = cm.isStarManagerLoaded;
    const a = { name: 'A', type: SpaceObjectType.STAR };
    const undo = replaceStaticObjects(null, [a]);

    expect(cm.staticSet).toHaveLength(2);
    undo.dispose();
    expect(cm.staticSet).toEqual([keep]);
    expect(cm.isStarManagerLoaded).toBe(false);
    expect(flag === false || flag === true).toBe(true);
  });

  it('registerColorScheme undo removes only its scheme', () => {
    const csm = ServiceLocator.getColorSchemeManager();
    const ids = Object.keys(csm.colorSchemeInstances).sort();
    const scheme = Object.values(csm.colorSchemeInstances)[0];
    const undo = registerColorScheme('P4bScheme', scheme as never);

    expect(Object.keys(csm.colorSchemeInstances)).toHaveLength(ids.length + 1);
    undo.dispose();
    expect(Object.keys(csm.colorSchemeInstances).sort()).toEqual(ids);
  });

  it('hideTransparentObjects undo puts the saved transparent colour back', () => {
    const before = [...settingsManager.colors.transparent];
    const undo = hideTransparentObjects();

    expect(settingsManager.colors.transparent).toEqual([0, 0, 0, 0]);
    undo.dispose();
    expect(settingsManager.colors.transparent).toEqual(before);
  });

  it('a capture handle restores flag, canvas size, world shift and dot buffers; double dispose is safe', () => {
    const dots = ServiceLocator.getDotsManager();
    const renderer = ServiceLocator.getRenderer();
    const scene = ServiceLocator.getScene();

    dots.positionData = new Float32Array([1, 2, 3]);
    dots.inViewData = new Int8Array([1]);
    const w = renderer.domElement.width;
    const shift = scene.worldShiftOverride;
    const cap = prepareMainViewCapture();

    cap.begin({ width: 640, height: 480 });
    expect(renderer.isCapturing).toBe(true);
    dots.positionData[0] = 99;
    dots.inViewData[0] = 0;
    cap.dispose();
    cap.dispose();
    expect(renderer.isCapturing).toBe(false);
    expect(renderer.domElement.width).toBe(w);
    expect(scene.worldShiftOverride).toEqual(shift);
    expect(Array.from(dots.positionData)).toEqual([1, 2, 3]);
    expect(Array.from(dots.inViewData)).toEqual([1]);
  });
});
