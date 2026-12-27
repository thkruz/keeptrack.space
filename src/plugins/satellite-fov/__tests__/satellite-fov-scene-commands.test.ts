/* eslint-disable dot-notation */
/**
 * SatelliteFov behaviour through the scene FOV commands (setFovCone, findFovMesh, listFovMeshes, removeFovMesh).
 * Replaces the P9d-deleted tests that mocked coneFactory internals: the commands run for real against a scene
 * double (test/environment/fov-scene-double.ts) and the tests read the cones the scene ends up holding.
 */
import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { listFovMeshes, setFovCone } from '@app/plugin-api/scene';
import { SatelliteFov } from '@app/plugins/satellite-fov/satellite-fov';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { installFovSceneDouble } from '@test/environment/fov-scene-double';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const setPrimary = (obj: unknown) => vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockImplementation((() => obj) as never);
const cones = () => listFovMeshes('cone').map((m) => `${m.sourceId}->${m.targetId}`);

describe('SatelliteFov through the scene FOV commands', () => {
  let plugin: SatelliteFov;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let double: ReturnType<typeof installFovSceneDouble>;
  let emit: ReturnType<typeof vi.spyOn>;
  const used = () => emit.mock.calls.some((c) => c[0] === EventBusEvent.pluginActionUsed && c[1] === 'SatelliteFov');

  beforeEach(() => {
    vi.useFakeTimers();
    PluginRegistry.unregisterAllPlugins();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new SatelliteFov();
    websiteInit(plugin);
    double = installFovSceneDouble({ [defaultSat.id]: 'ISS', 1: 'HST', 9: 'HST' });
    setPrimary(defaultSat);
    emit = vi.spyOn(EventBus.getInstance(), 'emit');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('toggleFovCone_ (C shortcut)', () => {
    it('creates an earth-centre cone when none exists and reports the action', () => {
      p().toggleFovCone_();

      expect(cones()).toEqual([`${defaultSat.id}->-1`]);
      expect(used()).toBe(true);
    });

    it('removes the earth-centre cone on the second press and does not report it', () => {
      setFovCone(defaultSat.id);
      emit.mockClear();

      p().toggleFovCone_();

      expect(cones()).toEqual([]);
      expect(used()).toBe(false);
    });

    it('removes only the earth-centre cone when the satellite also has a sat-to-sat cone', () => {
      setFovCone(defaultSat.id);
      setFovCone(defaultSat.id, { fieldOfView: 3, targetId: 1 });

      p().toggleFovCone_();

      expect(cones()).toEqual([`${defaultSat.id}->1`]);
    });

    it('toggles the right cone off after an earlier cone was removed (creation ids go stale)', () => {
      setFovCone(5);
      setFovCone(defaultSat.id);
      // Remove the first cone: the selected satellite's cone moves from index 1 to 0.
      double.cone.meshes.splice(0, 1);

      p().toggleFovCone_();

      expect(double.cone.meshes).toHaveLength(0);
    });
  });

  describe('toggleSatToSatCone_ (V shortcut)', () => {
    beforeEach(() => {
      SatSelection.getInstance().secondarySatObj = { id: 1 } as never;
    });

    it('generates a sat-to-sat cone toward the secondary satellite', () => {
      p().toggleSatToSatCone_();

      expect(cones()).toEqual([`${defaultSat.id}->1`]);
      expect(listFovMeshes('cone')[0].targetName).toBe('HST');
      expect(used()).toBe(true);
    });

    it('removes an existing sat-to-sat cone and leaves the earth-centre one', () => {
      setFovCone(defaultSat.id);
      setFovCone(defaultSat.id, { fieldOfView: 3, targetId: 1 });

      p().toggleSatToSatCone_();

      expect(cones()).toEqual([`${defaultSat.id}->-1`]);
    });
  });

  it('handleCreateSatToSat_ generates a cone with the form angle for a valid target', () => {
    const catalog = ServiceLocator.getCatalogManager();

    catalog.sccNum2Id = vi.fn().mockReturnValue(1);
    (getEl('sat-fov-s2s-target-scc') as HTMLInputElement).value = '25544';
    (getEl('sat-fov-s2s-fov-angle') as HTMLInputElement).value = '3';

    p().handleCreateSatToSat_();

    const [cone] = listFovMeshes('cone');

    expect(cone.sourceId).toBe(defaultSat.id);
    expect(cone.targetId).toBe(1);
    expect(cone.fieldOfView).toBe(3);
  });

  it('handleFormChange_ edits the existing cone with the parsed settings and does not report a new action', () => {
    setFovCone(defaultSat.id);
    emit.mockClear();
    (getEl('sat-fov-fov-angle') as HTMLInputElement).value = '5';

    p().handleFormChange_();

    expect(listFovMeshes('cone')).toHaveLength(1);
    expect(listFovMeshes('cone')[0].fieldOfView).toBe(5);
    expect(used()).toBe(false);
  });

  it.each([
    ['sat-fov-fov-angle', '90'],
    ['sat-fov-fov-angle', '120'],
    ['sat-fov-fov-angle', ''],
    ['sat-fov-fov-angle', '1e9'],
    ['sat-fov-opacity', ''],
    ['sat-fov-red', '1e9'],
  ])('handleFormChange_ leaves the cone unchanged and toasts when %s is "%s"', (inputId, value) => {
    setFovCone(defaultSat.id);
    const before = { ...listFovMeshes('cone')[0] };
    const toast = vi.fn();

    ServiceLocator.getUiManager().toast = toast as never;

    (getEl('sat-fov-fov-angle') as HTMLInputElement).value = '5';
    (getEl(inputId) as HTMLInputElement).value = value;

    p().handleFormChange_();

    expect(listFovMeshes('cone')[0]).toEqual(before);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it.each(['90', '120', '', '1e9'])('the default cone form resets an angle of "%s" and toasts', (value) => {
    const toast = vi.fn();

    ServiceLocator.getUiManager().toast = toast as never;
    const input = getEl('sat-fov-default-fov-angle') as HTMLInputElement;

    input.value = value;
    p().handleDefaultFormChange_();

    expect(input.value).toBe('3');
    expect(toast).toHaveBeenCalledTimes(1);
  });

  describe('cone list rendering', () => {
    // setInnerHtml defers the DOM write via requestIdleCallback (polyfilled as setTimeout).
    const flush = () => vi.advanceTimersByTimeAsync(1);

    it('disables the reset button and renders nothing when there are no earth-centre cones', async () => {
      p().updateEarthCenterConesList_();
      await flush();

      expect(getEl('reset-sat-fov-cones-button')!.getAttribute('disabled')).toBe('true');
      expect(getEl('sat-fov-active-cones')!.innerHTML).toBe('');
    });

    it('enables the reset button and renders a row per earth-centre cone', async () => {
      setFovCone(defaultSat.id);
      setFovCone(2);
      double.cone.meshes[1].obj.name = 'HST2';

      p().updateEarthCenterConesList_();
      await flush();

      expect(getEl('reset-sat-fov-cones-button')!.hasAttribute('disabled')).toBe(false);
      expect(getEl('sat-fov-active-cones')!.innerHTML).toContain('ISS');
      expect(getEl('sat-fov-active-cones')!.innerHTML).toContain('HST2');
    });

    it('renders sat-to-sat cone rows with a source and target label', async () => {
      setFovCone(defaultSat.id, { fieldOfView: 3, targetId: 1 });

      p().updateSatToSatConesList_();
      await flush();

      expect(getEl('sat-fov-s2s-active-cones')!.innerHTML).toContain('ISS');
      expect(getEl('sat-fov-s2s-active-cones')!.innerHTML).toContain('HST');
    });
  });

  describe('remove icons in the cone lists', () => {
    const flush = () => vi.advanceTimersByTimeAsync(1);
    const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    it('a freshly written earth-centre remove icon works at once, after the deferred list write', async () => {
      setFovCone(defaultSat.id);
      setFovCone(2);
      p().updateEarthCenterConesList_();
      await flush();

      const icons = getEl('sat-fov-active-cones')!.querySelectorAll('.remove-sensor');

      expect(icons).toHaveLength(2);
      click(icons[1]);

      expect(cones()).toEqual([`${defaultSat.id}->-1`]);
    });

    it('a freshly written sat-to-sat remove icon removes only that cone', async () => {
      setFovCone(defaultSat.id);
      setFovCone(defaultSat.id, { fieldOfView: 3, targetId: 1 });
      p().updateSatToSatConesList_();
      await flush();

      click(getEl('sat-fov-s2s-active-cones')!.querySelector('.remove-s2s-sensor')!);

      expect(cones()).toEqual([`${defaultSat.id}->-1`]);
    });

    it('one click removes one cone however often the unchanged list was rewritten', async () => {
      setFovCone(defaultSat.id);
      setFovCone(2);
      p().updateEarthCenterConesList_();
      await flush();
      p().updateEarthCenterConesList_();
      await flush();
      const removed: number[] = [];
      const host = getEl('sat-fov-active-cones')!;

      host.addEventListener('click', () => removed.push(listFovMeshes('cone').length));
      click(host.querySelectorAll('.remove-sensor')[0]);

      expect(cones()).toEqual(['2->-1']);
      expect(removed).toEqual([1]);
    });
  });

  describe('renderSatToSatConeRow_', () => {
    const view = (sourceId: number, sourceName: string, target?: { id: number; name: string }) => {
      double.objectFor(sourceId)!.name = sourceName;
      if (target) {
        double.objectFor(target.id)!.name = target.name;
      }

      return setFovCone(sourceId, { fieldOfView: 3, targetId: target?.id });
    };
    const render = (mesh: ReturnType<typeof view>) => {
      const host = document.createElement('div');

      host.innerHTML = p().constructor.renderSatToSatConeRow_(mesh);

      return host;
    };

    it('writes the source and target ids and an arrow label', () => {
      const host = render(view(3, 'ISS', { id: 9, name: 'HST' }));
      const cone = host.querySelector('.active-s2s-cone-sensor') as HTMLElement;
      const remove = host.querySelector('.remove-s2s-sensor') as HTMLElement;

      expect(cone.dataset.id).toBe('3');
      expect(cone.dataset.targetId).toBe('9');
      expect(remove.dataset.id).toBe('3');
      expect(remove.dataset.targetId).toBe('9');
      expect(cone.textContent!.replace(/\s+/gu, ' ').trim()).toBe('ISS → HST');
    });

    it('highlights the row of the selected satellite only', () => {
      const selected = render(view(defaultSat.id, 'SEL', { id: 9, name: 'HST' }));
      const other = render(view(defaultSat.id + 1, 'OTH', { id: 9, name: 'HST' }));

      expect(selected.querySelector('span')!.getAttribute('style')).toContain('--color-dark-text-accent');
      expect(other.querySelector('span')!.getAttribute('style')).toBeNull();
    });

    it('has no highlight when nothing is selected', () => {
      const mesh = view(defaultSat.id, 'SEL', { id: 9, name: 'HST' });

      setPrimary(null);

      expect(render(mesh).querySelector('span')!.getAttribute('style')).toBeNull();
    });

    it('uses -1 and the unknown label when the target is missing', () => {
      const host = render(view(3, 'ISS'));
      const cone = host.querySelector('.active-s2s-cone-sensor') as HTMLElement;

      expect(cone.dataset.targetId).toBe('-1');
      expect(host.querySelector('.remove-s2s-sensor')!.getAttribute('data-target-id')).toBe('-1');
      expect(cone.textContent).toContain('ISS →');
      expect(cone.textContent).not.toContain('undefined');
    });

    it('escapes both names', () => {
      const host = render(view(3, '<i>a</i>', { id: 9, name: '<u>b</u>' }));

      expect(host.querySelector('i')).toBeNull();
      expect(host.querySelector('u')).toBeNull();
      expect(host.querySelector('.active-s2s-cone-sensor')!.textContent).toContain('<i>a</i> → <u>b</u>');
    });
  });
});
