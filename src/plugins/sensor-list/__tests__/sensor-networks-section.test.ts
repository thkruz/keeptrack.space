import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { removeSavedSite, saveSites } from '@app/app/sensors/custom-site-registry';
import { getSensorNetworks, saveSensorNetwork } from '@app/app/sensors/sensor-network-registry';
import { SensorManager } from '@app/app/sensors/sensorManager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { makeSiteSource, mockPersistence } from '@app/plugins/sensor/__tests__/saved-site-test-utils';
import { SensorListPlugin } from '@app/plugins/sensor-list/sensor-list';
import { SensorNetworksSection } from '@app/plugins/sensor-list/sensor-networks-section';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const A = 'Custom Sensor-aaa';
const B = 'Custom Sensor-bbb';
const LANGS = ['cs', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'ru', 'uk', 'zh'];

describe('Sensor List: own networks', () => {
  let sm: SensorManager;
  const onUsed = vi.fn();
  let stop: (() => void) | null = null;
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(`#sensor-networks-section ${selector}`);
  const open = () => {
    document.body.innerHTML = '<section id="sensor-networks-section"></section>';
    stop = new SensorNetworksSection(onUsed).init();
  };
  const submit = () => $('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  const type = (text: string) => {
    const input = $<HTMLInputElement>('#sensor-network-name')!;

    input.value = text;
    input.dispatchEvent(new Event('input'));
  };

  beforeEach(() => {
    setupStandardEnvironment();
    mockPersistence();
    onUsed.mockClear();
    sm = new SensorManager();
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(sm);
    ServiceLocator.getUiManager().toast = vi.fn();
  });

  afterEach(() => {
    stop?.();
    stop = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it.each(LANGS)('locale %s has every string with its placeholder', (lang) => {
    const json = JSON.parse(readFileSync(resolve(__dirname, `../locales/${lang}.src.json`), 'utf8')).plugins.SensorListPlugin;

    for (const key of ['myNetworks', 'networkName', 'networkSites']) {
      expect(json.labels[key]).toBeTruthy();
    }
    for (const key of ['newNetwork', 'saveNetwork', 'cancelNetwork']) {
      expect(json.buttons[key]).toBeTruthy();
    }
    for (const key of ['networkNeedsName', 'networkNeedsSites', 'networkHasNoSites']) {
      expect(json.errorMsgs[key]).toBeTruthy();
    }
    expect(json.labels.networkSiteCount).toContain('{count}');
    expect(json.buttons.editNetwork).toContain('{name}');
    expect(json.buttons.removeNetwork).toContain('{name}');
    expect(json.help.tipNetworks).toBeTruthy();
  });

  it('the menu carries the section', () => {
    expect(new SensorListPlugin().sideMenuElementHtml).toContain('id="sensor-networks-section"');
  });

  it('is hidden until a custom site is saved, then offers a new network', () => {
    open();
    expect(document.getElementById('sensor-networks-section')!.style.display).toBe('none');
    saveSites([makeSiteSource(A, 'Alpha')]);
    expect(document.getElementById('sensor-networks-section')!.style.display).toBe('');
    expect($('#sensor-network-new')).not.toBeNull();
  });

  it('makes a network from the ticked sites and selects it as one', () => {
    saveSites([makeSiteSource(A, '<b>Alpha</b>'), makeSiteSource(B, 'Bravo')]);
    open();
    $('#sensor-network-new')!.click();
    submit();
    expect(getSensorNetworks()).toEqual([]);
    type('<img src=x>');
    submit();
    expect(getSensorNetworks()).toEqual([]);
    expect(ServiceLocator.getUiManager().toast).toHaveBeenCalledTimes(2);
    for (const box of document.querySelectorAll<HTMLInputElement>('#sensor-network-form input[type=checkbox]')) {
      box.click();
    }
    submit();

    expect(getSensorNetworks()).toMatchObject([{ name: '<img src=x>', siteIds: [A, B] }]);
    expect($('form')).toBeNull();
    expect($('img')).toBeNull();
    expect($('.sensor-name')!.textContent).toBe('<img src=x>');

    $('[data-sensor-network]')!.click();
    expect(sm.currentSensors.map((s) => s.objName)).toEqual([A, B]);
    expect(onUsed).toHaveBeenCalledTimes(1);
    expect($('.sensor-badge')).not.toBeNull();
    expect($('[data-sensor-network]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps what was typed when the section is redrawn', () => {
    saveSites([makeSiteSource(A, 'Alpha')]);
    open();
    $('#sensor-network-new')!.click();
    type('Half a na');
    saveSites([makeSiteSource(B, 'Bravo')]);

    expect($<HTMLInputElement>('#sensor-network-name')!.value).toBe('Half a na');
    expect(document.querySelectorAll('#sensor-network-form input[type=checkbox]')).toHaveLength(2);
    expect(document.activeElement?.id).toBe('sensor-network-name');
  });

  it('a change to the selected network is used at once, and removing it clears the selection', () => {
    saveSites([makeSiteSource(A, 'Alpha'), makeSiteSource(B, 'Bravo')]);
    saveSensorNetwork({ name: 'Mine', siteIds: [A] });
    open();
    $('[data-sensor-network]')!.click();
    $('[data-edit-network]')!.click();
    document.querySelectorAll<HTMLInputElement>('#sensor-network-form input[type=checkbox]')[1].click();
    submit();
    expect(sm.currentSensors.map((s) => s.objName)).toEqual([A, B]);

    $('[data-remove-network]')!.click();
    expect(getSensorNetworks()).toEqual([]);
    expect(sm.currentSensors).toEqual([]);
  });

  it('says so when no site of the network is saved any more', () => {
    saveSites([makeSiteSource(A, 'Alpha')]);
    saveSensorNetwork({ name: 'Mine', siteIds: [A] });
    open();
    removeSavedSite(A);
    $('[data-sensor-network]')!.click();

    expect(sm.currentSensors).toEqual([]);
    expect(onUsed).not.toHaveBeenCalled();
    expect(ServiceLocator.getUiManager().toast).toHaveBeenCalledTimes(1);
  });
});
