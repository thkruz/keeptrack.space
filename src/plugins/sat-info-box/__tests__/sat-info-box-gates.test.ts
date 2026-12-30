/* eslint-disable dot-notation, @typescript-eslint/no-explicit-any */

import { setElsetReceivedAt } from '@app/app/data/catalog-provenance';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setMeasuredPositionErrors } from '@app/engine/data/satellite-position-error';
import { t7e } from '@app/engine/locales/keys';
import { HELP_ICON_CLASS, PHONE_QUERY, watchPhoneHelpIcons } from '@app/plugins/sat-info-box/phone-help-icons';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const flushPromises = async () => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
};

describe('SatInfoBox gate coverage', () => {
  let plugin: SatInfoBox;
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new SatInfoBox();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('addListenerToCollapseElement', () => {
    const build = () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="gate-section"><div class="hdr"><i id="gate-section-collapse" class="material-icons">expand_less</i></div></div>');

      return document.getElementById('gate-section') as HTMLElement;
    };

    afterEach(() => {
      document.getElementById('gate-section')?.remove();
    });

    it('toggles the collapsed state and the arrow glyph on each click', () => {
      const section = build();
      const arrow = document.getElementById('gate-section-collapse')!;

      plugin.addListenerToCollapseElement(section);
      arrow.parentElement!.click();

      expect(section.classList.contains('collapsed')).toBe(true);
      expect(arrow.classList.contains('collapse-closed')).toBe(true);
      expect(arrow.textContent).toBe('expand_more');

      arrow.parentElement!.click();

      expect(section.classList.contains('collapsed')).toBe(false);
      expect(arrow.textContent).toBe('expand_less');
    });

    it('keeps an external collapse flag in step with the clicks', () => {
      const section = build();
      const ref = { value: false };

      plugin.addListenerToCollapseElement(section, ref);
      document.getElementById('gate-section-collapse')!.parentElement!.click();
      expect(ref.value).toBe(true);
      document.getElementById('gate-section-collapse')!.parentElement!.click();
      expect(ref.value).toBe(false);
    });

    it('does nothing without a section', () => {
      expect(() => plugin.addListenerToCollapseElement(null)).toThrow(/not found/u);
    });
  });

  describe('initDraggabilly', () => {
    const fire = (name: string) => p().draggie_.on.mock.calls.find((c: unknown[]) => c[0] === name)[1]();

    beforeEach(() => {
      if (!document.getElementById('search-results')) {
        document.body.insertAdjacentHTML('beforeend', '<div id="search-results"></div>');
      }
    });

    it('skips dragging in mobile mode', () => {
      settingsManager.isMobileModeEnabled = true;
      p().draggie_ = null;

      p().initDraggabilly();

      expect(p().draggie_).toBeNull();
      settingsManager.isMobileModeEnabled = false;
    });

    it('undocks and enlarges the box when a drag starts', () => {
      settingsManager.isMobileModeEnabled = false;
      p().initDraggabilly();
      const box = document.getElementById('sat-infobox')!;
      const results = document.getElementById('search-results')!;

      box.classList.add('satinfo-fixed');
      box.style.height = '10px';
      fire('dragStart');

      expect(box.style.height).toBe('fit-content');
      expect(box.style.maxHeight).toBe('80%');
      expect(box.classList.contains('satinfo-fixed')).toBe(false);
      expect(results.style.maxHeight).toBe('85%');
      expect(box.style.bottom).toBe('auto');
    });

    it('does not rewrite styles that are already set on a repeat drag', () => {
      p().initDraggabilly();
      fire('dragStart');
      const box = document.getElementById('sat-infobox')!;
      const setter = vi.spyOn(box.style, 'height', 'set');

      fire('dragStart');

      expect(setter).not.toHaveBeenCalled();
    });

    it('raises the box above the others on pointer down', () => {
      p().initDraggabilly();
      const box = document.getElementById('sat-infobox')!;

      box.style.zIndex = '';
      fire('pointerDown');

      expect(Number(box.style.zIndex)).toBeGreaterThan(0);
    });
  });

  describe('copyAllValues_', () => {
    const arrange = (secondary: unknown) => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      const toast = vi.fn();

      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
      mockSelection({ secondarySatObj: secondary });

      return { writeText, toast };
    };

    it('copies the box text and confirms with a toast', async () => {
      const { writeText, toast } = arrange(null);

      p().copyAllValues_();
      await flushPromises();

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).not.toContain('Secondary');
      expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.normal);
    });

    it('appends the secondary object as its own block', async () => {
      const { writeText } = arrange({ name: 'HST', sccNum: '20580', intlDes: '1990-037B', inclination: 28.47, period: 95.4 });

      p().copyAllValues_();
      await flushPromises();

      expect(writeText.mock.calls[0][0]).toContain('\n\n---');
      expect(writeText.mock.calls[0][0]).toContain('NORAD: 20580');
    });

    it('swallows a rejected clipboard write without toasting', async () => {
      const { writeText, toast } = arrange(null);

      writeText.mockRejectedValue(new Error('denied'));
      p().copyAllValues_();
      await flushPromises();

      expect(toast).not.toHaveBeenCalled();
    });
  });

  describe('copyIdentifier_', () => {
    const setValue = (text: string) => {
      document.getElementById('sat-objnum')!.textContent = text;
    };
    const arrange = () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      const toast = vi.fn();

      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);

      return { writeText, toast };
    };

    it('copies the identifier and toasts', async () => {
      const { writeText, toast } = arrange();

      setValue('25544');
      p().copyIdentifier_('sat-objnum');
      await flushPromises();

      expect(writeText).toHaveBeenCalledWith('25544');
      expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.normal);
    });

    it('ignores an empty value', () => {
      const { writeText } = arrange();

      setValue('');
      p().copyIdentifier_('sat-objnum');

      expect(writeText).not.toHaveBeenCalled();
    });

    it.each(['satInfoBox.notAvailable', 'satInfoBox.notAvailableJscVimpel'])('ignores the %s placeholder', (key) => {
      const { writeText } = arrange();

      setValue(t7e(key as Parameters<typeof t7e>[0]));
      p().copyIdentifier_('sat-objnum');

      expect(writeText).not.toHaveBeenCalled();
    });

    it('does nothing when the Clipboard API is unavailable', () => {
      const { toast } = arrange();

      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      setValue('25544');
      p().copyIdentifier_('sat-objnum');

      expect(toast).not.toHaveBeenCalled();
    });

    it('swallows a rejected write', async () => {
      const { writeText, toast } = arrange();

      writeText.mockRejectedValue(new Error('denied'));
      setValue('25544');
      p().copyIdentifier_('sat-objnum');
      await flushPromises();

      expect(writeText).toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });
  });

  describe('createContainer', () => {
    it('inserts the box into the canvas holder when it exists', () => {
      document.getElementById('sat-infobox')?.remove();
      settingsManager.isMobileModeEnabled = true;

      p().createContainer();

      expect(document.getElementById('canvas-holder')?.querySelector('#sat-infobox')).not.toBeNull();
      expect(document.getElementById('sat-infobox')?.getAttribute('role')).toBe('region');
      settingsManager.isMobileModeEnabled = false;
    });

    it('orders and renders elements that carry no order or html, and tolerates a failed insert', () => {
      document.getElementById('sat-infobox')?.remove();
      PluginRegistry.getPlugin(SatInfoBox)?.addElement({ html: null, order: undefined } as never);
      PluginRegistry.getPlugin(SatInfoBox)?.addElement({ html: null, order: 5 } as never);
      const insert = vi.spyOn(HTMLElement.prototype, 'insertAdjacentHTML').mockImplementation(() => undefined);

      p().createContainer();

      expect(insert).toHaveBeenCalled();
      expect(p().isHtmlReady_).toBe(true);
    });
  });

  describe('updateConfidenceDom_', () => {
    const satWith = (score: string, over: Record<string, unknown> = {}) =>
      Object.assign(new Satellite({ ...defaultSat, id: 0 }), { tle1: `${defaultSat.tle1.slice(0, 64)}${score}`, ...over });
    /** Sets the simulation clock to this many days after the element set. */
    const setClock = (days: number) => {
      ServiceLocator.getTimeManager().simulationTimeObj = new Date(defaultSat.toTle().epoch.toDateTime().getTime() + days * 86_400_000);
    };
    const errorDom = () => document.getElementById('sat-position-error') as HTMLElement;
    const dom = () => document.getElementById('sat-confidence') as HTMLElement;

    beforeEach(() => {
      if (!document.getElementById('sat-confidence')) {
        document.body.insertAdjacentHTML('beforeend', '<div id="sat-confidence"></div>');
      }
      if (!errorDom()) {
        document.body.insertAdjacentHTML('beforeend', '<div id="sat-position-error"></div>');
      }
      setMeasuredPositionErrors(null);
      dom().innerHTML = 'untouched';
      settingsManager.dataSources.externalTLEsOnly = false;
    });

    it.each([
      [0.4, '9', 'green', '~0.4 km'],
      [0.4, '5', 'orange', '~0.4 km'],
      [4, '9', 'orange', '~4 km'],
      [44, '9', 'red', '~44 km'],
    ])('shows a measured %s km error from a source with score %s as %s', (rss, score, color, text) => {
      setClock(1);
      setMeasuredPositionErrors(() => ({ rss, intervalDays: 1 }));
      p().updateConfidenceDom_(satWith(score));

      expect(dom().style.color).toBe(color);
      expect(dom().innerHTML).not.toMatch(/\d/u);
      expect(errorDom().innerHTML).toBe(`${text}, ${t7e('satInfoBox.PositionError.measured')}`);
    });

    it('shows when the orbit data was received, or N/A when that is not known', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="sat-received"></div>');
      const received = document.getElementById('sat-received') as HTMLElement;
      const sat = satWith('9');

      p().updateCatalogIdentifierRows_(sat, 'N/A');
      expect(received.innerHTML).toBe('N/A');
      setElsetReceivedAt(sat, 1798635600);
      p().updateCatalogIdentifierRows_(sat, 'N/A');
      expect(received.innerHTML).toBe('2026-12-30 13:00 UTC');
      received.remove();
    });

    it('says when the error is modeled, and grows it with the simulation clock', () => {
      const km = (days: number) => {
        setClock(days);
        p().updateConfidenceDom_(satWith('9'));

        return parseFloat(errorDom().innerHTML.replace(/[~,]/gu, ''));
      };

      expect(km(10)).toBeGreaterThan(km(1));
      expect(errorDom().innerHTML).toContain(t7e('satInfoBox.PositionError.modeled'));
    });

    it('shows gray external text when only external TLEs are used', () => {
      settingsManager.dataSources.externalTLEsOnly = true;
      p().updateConfidenceDom_(satWith('9'));

      expect(dom().style.color).toBe('gray');
      expect(dom().innerHTML).toBe(t7e('satInfoBox.Confidence.external'));
    });

    it('leaves the field alone for static objects, sensors and missing satellites', () => {
      p().updateConfidenceDom_(satWith('9', { isStatic: () => true }));
      p().updateConfidenceDom_(satWith('9', { isSensor: () => true }));
      p().updateConfidenceDom_(null);

      expect(dom().innerHTML).toBe('untouched');
    });
  });

  describe('setSatInfoBoxMissile_', () => {
    it('hides the orbital rows and the mission and identifier sections', () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="gate-row"><span id="sat-apogee"></span></div><div id="gate-row2"><span id="sat-period"></span></div><div id="sat-mission-data"></div><div id="sat-identifier-data"></div>'
      );

      p().setSatInfoBoxMissile_();

      expect(document.getElementById('sat-apogee')!.parentElement!.style.display).toBe('none');
      expect(document.getElementById('sat-period')!.parentElement!.style.display).toBe('none');
      expect(document.getElementById('sat-mission-data')!.style.display).toBe('none');
      expect(document.getElementById('sat-identifier-data')!.style.display).toBe('none');
    });
  });
});

describe('watchPhoneHelpIcons', () => {
  let root: HTMLElement;
  let phone: boolean;
  let changeHandler: (() => void) | null;
  const removeListener = vi.fn();

  const addRow = (label: string) => {
    root.insertAdjacentHTML('beforeend', `<div class="sat-info-row"><div class="sat-info-key" kt-tooltip="${label} help">${label}</div></div>`);
  };

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '<div id="watch-root"></div>';
    root = document.getElementById('watch-root')!;
    phone = true;
    changeHandler = null;
    removeListener.mockReset();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);

      return 0;
    });
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        get matches() {
          return query === PHONE_QUERY && phone;
        },
        addEventListener: (_type: string, cb: () => void) => {
          changeHandler = cb;
        },
        removeEventListener: removeListener,
      }))
    );
    window.matchMedia = (globalThis as any).matchMedia;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('converts existing rows right away on a phone', () => {
    addRow('Apogee');
    const stop = watchPhoneHelpIcons(root);

    expect(root.querySelectorAll(`.${HELP_ICON_CLASS}`)).toHaveLength(1);
    stop();
  });

  it('converts rows added later through the mutation observer', async () => {
    const stop = watchPhoneHelpIcons(root);

    addRow('Perigee');
    await flushPromises();

    expect(root.querySelectorAll(`.${HELP_ICON_CLASS}`)).toHaveLength(1);
    stop();
  });

  it('restores label tooltips when the viewport leaves phone size', () => {
    addRow('Apogee');
    const stop = watchPhoneHelpIcons(root);

    phone = false;
    changeHandler?.();

    expect(root.querySelectorAll(`.${HELP_ICON_CLASS}`)).toHaveLength(0);
    expect(root.querySelector('.sat-info-key')?.getAttribute('kt-tooltip')).toBe('Apogee help');
    stop();
  });

  it('stops listening when disposed', () => {
    const stop = watchPhoneHelpIcons(root);

    stop();

    expect(removeListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('still syncs once when matchMedia is unavailable', () => {
    vi.unstubAllGlobals();
    (window as any).matchMedia = undefined;
    addRow('Apogee');
    const stop = watchPhoneHelpIcons(root);

    expect(root.querySelectorAll(`.${HELP_ICON_CLASS}`)).toHaveLength(0);
    expect(typeof stop).toBe('function');
    stop();
  });
});
