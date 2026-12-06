import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget, NO_FOCUS_ID } from '@app/engine/core/focus-target';
import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { Kilometers, Satellite, TemeVec3 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SatSelection', () => {
  let selection: SatSelection;
  const focus = () => FocusTarget.getInstance();

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    selection = SatSelection.getInstance();

    ServiceLocator.getColorSchemeManager().colorData = new Array(100).fill(0) as unknown as Float32Array<ArrayBuffer>;
    ServiceLocator.getDotsManager().sizeData = new Array(100).fill(0) as unknown as Int8Array;
    ServiceLocator.getDotsManager().positionData = new Array(100).fill(0) as unknown as Float32Array;
    ServiceLocator.getCatalogManager().objectCache = [0, 1, 2].map((id) => new Satellite({ ...defaultSat, id }));
    ServiceLocator.getCatalogManager().objectCache.forEach((sat) => {
      sat.active = true;
      (sat as unknown as { position: TemeVec3 }).position = {
        x: 10000 as Kilometers,
        y: 10000 as Kilometers,
        z: 10000 as Kilometers,
      } as TemeVec3;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('init() twice registers each EventBus listener once', () => {
    const bus = EventBus.getInstance();

    selection.init();
    const draw = bus.events[EventBusEvent.endOfDraw].length;
    const reload = bus.events[EventBusEvent.catalogReloaded].length;

    selection.init();

    expect(bus.events[EventBusEvent.endOfDraw]).toHaveLength(draw);
    expect(bus.events[EventBusEvent.catalogReloaded]).toHaveLength(reload);
  });

  it('init() re-registers after the EventBus listeners are cleared', () => {
    const bus = EventBus.getInstance();

    selection.init();
    bus.unregisterAllEvents();
    const draw = bus.events[EventBusEvent.endOfDraw]?.length ?? 0;

    selection.init();

    expect(bus.events[EventBusEvent.endOfDraw]).toHaveLength(draw + 1);
  });

  it('is a singleton that reset() replaces', () => {
    expect(SatSelection.getInstance()).toBe(selection);
    SatSelection.reset();
    expect(SatSelection.getInstance()).not.toBe(selection);
  });

  it('selects a primary object and stores its id on the FocusTarget', () => {
    const selected = vi.fn();

    EventBus.getInstance().on(EventBusEvent.selectSatData, selected);
    selection.select(1);

    expect(focus().primaryId).toBe(1);
    expect(selection.selectedSat).toBe(1);
    expect(selection.primarySatObj.id).toBe(1);
    expect(focus().getPrimaryObject(GetSatType.DEFAULT)?.id).toBe(1);
    expect(selected).toHaveBeenCalled();
  });

  it('deselects with -1 and puts back the no-selection placeholder', () => {
    selection.select(1);
    selection.select(-1);

    expect(focus().primaryId).toBe(NO_FOCUS_ID);
    expect(selection.primarySatObj.id).toBe(-1);
    expect(focus().getPrimaryObject()).toBeNull();
    expect(selection.lastSelected()).toBe(NO_FOCUS_ID);
  });

  it('sets and clears the secondary object', () => {
    selection.setSecondary(2, { silent: true });

    expect(focus().secondaryId).toBe(2);
    expect(selection.secondarySatObj?.id).toBe(2);
    expect(focus().getSecondaryObject()?.id).toBe(2);

    selection.setSecondary(-1, { silent: true });

    expect(focus().secondaryId).toBe(NO_FOCUS_ID);
    expect(selection.secondarySatObj).toBeNull();
  });

  it('swaps primary and secondary', () => {
    selection.select(0);
    selection.setSecondary(2, { silent: true });
    selection.switchPrimarySecondary();

    expect(focus().primaryId).toBe(2);
    expect(focus().secondaryId).toBe(0);
  });

  it('steps to the next and previous object, wrapping at both ends', () => {
    selection.select(1);
    selection.selectNext();
    expect(focus().primaryId).toBe(2);

    selection.selectNext();
    expect(focus().primaryId).toBe(0);

    selection.selectPrev();
    expect(focus().primaryId).toBe(2);

    selection.selectPrev();
    expect(focus().primaryId).toBe(1);
  });

  it('answers engine selection requests once init() registers it as the FocusTarget handler', () => {
    const select = vi.spyOn(selection, 'select');
    const setSecondary = vi.spyOn(selection, 'setSecondary');

    focus().requestSelect(2);
    expect(select).not.toHaveBeenCalled();

    selection.init();
    focus().requestSelect(2);
    focus().requestSecondary(1, true);

    expect(select).toHaveBeenCalledWith(2);
    expect(setSecondary).toHaveBeenCalledWith(1, { silent: true });
  });
});
