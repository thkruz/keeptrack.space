import { OemSatellite, ParsedOem } from '@app/app/objects/oem-satellite';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { EL } from '@app/plugins/sat-info-box/sat-info-box-html';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultMisl, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { CatalogSource, EpochUTC, J2000, Kilometers, KilometersPerSecond, Satellite, Seconds, SpaceObjectType, TleLine1, TleLine2, Vector3D } from 'ootk';
import { vi } from 'vitest';

const TLE1 = '1 25544U 98067A   21203.40407588  .00003453  00000-0  71172-4 0  9991' as TleLine1;
const TLE2 = '2 25544  51.6423 168.5744 0001475 184.3976 313.3642 15.48839820294053' as TleLine2;

const makeSat = (overrides: Partial<ConstructorParameters<typeof Satellite>[0]> = {}): Satellite =>
  new Satellite({
    id: 0,
    active: true,
    sccNum: '25544',
    intlDes: '1998-067A',
    country: 'USA',
    name: 'TEST SAT',
    type: SpaceObjectType.PAYLOAD,
    tle1: TLE1,
    tle2: TLE2,
    source: CatalogSource.CELESTRAK,
    ...overrides,
  });

const makeStateVector = (epochSec: number): J2000 =>
  new J2000(
    EpochUTC.fromDateTime(new Date(epochSec * 1000)),
    new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers),
    new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond)
  );

const makeOemSat = (): OemSatellite => {
  const startSec = (Date.UTC(2026, 0, 1) / 1000) as Seconds;
  const oem: ParsedOem = {
    header: {
      START_TIME: new Date(2026, 0, 1),
      STOP_TIME: new Date(2026, 0, 2),
      CCSDS_OEM_VERS: '2.0',
      CREATION_DATE: '2026-01-01T00:00:00',
      ORIGINATOR: 'TEST',
      COMMENT: ['NORAD_ID = 98101'],
    },
    dataBlocks: [
      {
        metadata: {
          OBJECT_NAME: 'TEST OEM',
          OBJECT_ID: '2026-001A',
          CENTER_NAME: 'EARTH',
          REF_FRAME: 'EME2000',
          TIME_SYSTEM: 'UTC',
          START_TIME: '2026-01-01T00:00:00',
          STOP_TIME: '2026-01-02T00:00:00',
        },
        ephemeris: [makeStateVector(startSec), makeStateVector(startSec + 60)],
      },
    ],
  };

  return new OemSatellite(oem);
};

describe('SatInfoBox updateHeaderData_ branches', () => {
  let plugin: SatInfoBox;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const html = (id: string) => getEl(id)!.innerHTML;
  const render = (obj: unknown) => {
    p().updateHeaderData_(obj);
    vi.runAllTimers();
  };
  const notAvailable = () => {
    render(defaultMisl);

    return html(EL.SOURCE);
  };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(2023, 1, 1);
    plugin = PluginRegistry.getPlugin(SatInfoBox)!;
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    p().isHtmlReady_ = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('guards and readiness', () => {
    it('ignores a missing object, a static object and a sensor', () => {
      getEl(EL.NAME)!.innerHTML = 'before';
      render(undefined);
      render({ isStatic: () => true, isSensor: () => false, name: 'static' });
      render(defaultSensor);

      expect(html(EL.NAME)).toBe('before');
    });

    it('retries after 500 ms while the HTML is not ready and renders once it is', () => {
      p().isHtmlReady_ = false;
      p().updateHeaderData_(makeSat({ name: 'LATE SAT' }));
      vi.advanceTimersByTime(499);
      expect(html(EL.NAME)).not.toBe('LATE SAT');

      p().isHtmlReady_ = true;
      vi.advanceTimersByTime(1);
      vi.runAllTimers();

      expect(html(EL.NAME)).toBe('LATE SAT');
    });

    it('warns and gives up once the retries are used up', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');

      p().isHtmlReady_ = false;
      timeoutSpy.mockClear();
      p().updateHeaderData_(makeSat(), 20);

      expect(warn).toHaveBeenCalledWith('SatInfoBox HTML never became ready; giving up on header update');
      expect(timeoutSpy).not.toHaveBeenCalled();
    });
  });

  describe('name and alternate fields', () => {
    it('escapes the name', () => {
      render(makeSat({ name: '<b>X</b>' }));

      expect(html(EL.NAME)).toBe('&lt;b&gt;X&lt;/b&gt;');
    });

    it('shows alt name and alt id when present', () => {
      render(makeSat({ altName: 'ALT NAME', altId: 'A-1' }));

      expect(html(EL.ALT_NAME)).toBe('ALT NAME');
      expect(html(EL.ALT_ID)).toBe('A-1');
      expect(getEl(EL.ALT_NAME)!.parentElement!.style.display).toBe('flex');
      expect(getEl(EL.ALT_ID)!.parentElement!.style.display).toBe('flex');
    });

    it('hides alt rows when the satellite has none', () => {
      render(makeSat({ altName: '', altId: '' }));

      expect(getEl(EL.ALT_NAME)!.parentElement!.style.display).toBe('none');
      expect(getEl(EL.ALT_ID)!.parentElement!.style.display).toBe('none');
    });

    it('hides the alt name when the setting turns it off but keeps the alt id', () => {
      const plugins = settingsManager.plugins as unknown as Record<string, { isShowAltName?: boolean }>;
      const previous = plugins.SatInfoBoxObject;

      plugins.SatInfoBoxObject = { isShowAltName: false };
      render(makeSat({ altName: 'ALT NAME', altId: 'A-1' }));
      plugins.SatInfoBoxObject = previous;

      expect(getEl(EL.ALT_NAME)!.parentElement!.style.display).toBe('none');
      expect(getEl(EL.ALT_ID)!.parentElement!.style.display).toBe('flex');
    });
  });

  describe('flag', () => {
    it('uses the ISS flag for NORAD 25544', () => {
      render(makeSat());

      expect(getEl(EL.FLAG)!.classList.value).toBe('fi fi-iss');
    });

    it('uses the country flag for other satellites', () => {
      render(makeSat({ sccNum: '25545', country: 'France' }));

      expect(getEl(EL.FLAG)!.classList.value).toMatch(/^fi fi-[a-z]{2}/u);
      expect(getEl(EL.FLAG)!.classList.value).not.toBe('fi fi-iss');
    });

    it('does not rewrite an unchanged flag class', () => {
      render(makeSat());
      const el = getEl(EL.FLAG)!;
      const before = el.classList.value;

      render(makeSat());

      expect(el.classList.value).toBe(before);
    });

    it('uses the OEM country for an OemSatellite', () => {
      const oemSat = makeOemSat();

      oemSat.country = 'France';
      render(oemSat);

      expect(getEl(EL.FLAG)!.classList.value).not.toBe('fi fi-iss');
      expect(getEl(EL.FLAG)!.classList.value.startsWith('fi ')).toBe(true);
    });
  });

  describe('identifier rows', () => {
    it('shows N/A for a missile in every identifier row', () => {
      const na = notAvailable();

      expect(na).not.toBe('');
      expect(html(EL.INTL_DES)).toBe(na);
      expect(html(EL.OBJNUM)).toBe(na);
      expect(html(EL.SOURCE)).toBe(na);
      expect(html(EL.POSITION_ERROR)).toBe(na);
    });

    it('resets the confidence colour for a non-Satellite', () => {
      getEl(EL.CONFIDENCE)!.style.color = 'red';
      render(defaultMisl);

      expect(getEl(EL.CONFIDENCE)!.style.color).toBe('');
    });

    it('fills the rows of an OEM satellite from its fields', () => {
      const oemSat = makeOemSat();

      oemSat.intlDes = '2026-001A';
      oemSat.source = 'My <Source>';
      render(oemSat);

      expect(html(EL.INTL_DES)).toBe('2026-001A');
      expect(html(EL.OBJNUM)).toBe(oemSat.sccNum);
      expect(html(EL.SOURCE)).toBe('My &lt;Source&gt;');
    });

    it('falls back for an OEM satellite without designator, number or source', () => {
      const oemSat = makeOemSat();

      oemSat.intlDes = '';
      oemSat.sccNum = '';
      oemSat.source = '';
      const na = notAvailable();

      render(oemSat);

      expect(html(EL.INTL_DES)).toBe(na);
      expect(html(EL.OBJNUM)).toBe(na);
      expect(html(EL.SOURCE)).not.toBe(na);
      expect(html(EL.SOURCE)).not.toBe('');
    });

    it('shows the designator, number and source name of a catalog satellite', () => {
      render(makeSat({ source: CatalogSource.CELESTRAK }));

      expect(html(EL.INTL_DES)).toBe('1998-067A');
      expect(html(EL.OBJNUM)).toBe('25544');
      expect(html(EL.SOURCE)).toBe('CelesTrak');
    });

    it('shows N/A for a missing, "none" or placeholder designator', () => {
      const na = notAvailable();

      for (const intlDes of ['', 'none']) {
        const sat = makeSat();

        sat.intlDes = intlDes;
        render(sat);
        expect(html(EL.INTL_DES)).toBe(na);
      }

      const placeholder = makeSat({ sccNum: '90001' });

      placeholder.intlDes = '1958-001A';
      render(placeholder);
      expect(html(EL.INTL_DES)).toBe(na);
    });

    it('shows the confidence and the position error of a catalog satellite', () => {
      render(makeSat());

      expect(html(EL.CONFIDENCE)).toMatch(/^[A-Z][a-z]+$/u);
      expect(html(EL.POSITION_ERROR)).toMatch(/^~[\d.,]+ km, modeled$/u);
    });
  });
});
