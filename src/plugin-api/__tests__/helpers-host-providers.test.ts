import { attachSatInfoBoxHost, type SatInfoBoxHost } from '@app/app/ui/sat-info-box-host';
import { Tooltips } from '@app/app/ui/tooltips';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { addSatInfoBoxSection, createTooltip, formatCatalogSourceName, isCurrentSelection } from '@app/plugin-api/helpers';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('plugin API helpers reach host services without naming plugin classes', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => vi.restoreAllMocks());

  it('createTooltip goes to the shared tooltip service even when no plugin is looked up', () => {
    const getPlugin = vi.spyOn(PluginRegistry, 'getPlugin');
    const create = vi.spyOn(Tooltips.getInstance(), 'createTooltip');
    const el = document.createElement('span');

    createTooltip(el);

    expect(create).toHaveBeenCalledWith(el);
    expect(getPlugin).not.toHaveBeenCalled();
  });

  it('createTooltip is a no-op without the tooltip service installed', () => {
    const el = document.createElement('span');

    el.setAttribute('kt-tooltip', 'x');

    expect(() => createTooltip(el)).not.toThrow();
  });

  it('addSatInfoBoxSection hands the section to the attached info box', () => {
    const host: SatInfoBoxHost = { addSection: vi.fn(), wireCollapsibleSection: vi.fn(), repositionForSearchResults: vi.fn() };
    const handle = attachSatInfoBoxHost(host);
    const onReady = vi.fn();
    const section = document.createElement('div');

    section.id = 'p1-section';
    document.body.appendChild(section);
    addSatInfoBoxSection({ html: () => '<div id="p1-section"></div>', order: 7, collapsibleSectionId: 'p1-section', onReady });
    EventBus.getInstance().emit(EventBusEvent.satInfoBoxInit);
    EventBus.getInstance().emit(EventBusEvent.satInfoBoxAddListeners);

    expect(host.addSection).toHaveBeenCalledWith({ html: '<div id="p1-section"></div>', order: 7 });
    expect(host.wireCollapsibleSection).toHaveBeenCalledWith(section);
    expect(onReady).toHaveBeenCalled();
    handle.dispose();
    section.remove();
  });

  it('addSatInfoBoxSection does nothing harmful without an info box', () => {
    const onReady = vi.fn();

    addSatInfoBoxSection({ html: '<div></div>', order: 1, onReady });

    expect(() => EventBus.getInstance().emit(EventBusEvent.satInfoBoxInit)).not.toThrow();
    EventBus.getInstance().emit(EventBusEvent.satInfoBoxAddListeners);
    expect(onReady).toHaveBeenCalled();
  });

  it('formats catalog source names and reports an empty selection without the info box plugin', () => {
    const getPlugin = vi.spyOn(PluginRegistry, 'getPlugin');

    expect(formatCatalogSourceName('Vimpel')).toBe('Vimpel');
    expect(formatCatalogSourceName('my-source')).toBe('my-source');
    expect(formatCatalogSourceName('unknown')).not.toBe('unknown');
    expect(isCurrentSelection()).toBe(true);
    expect(getPlugin).not.toHaveBeenCalled();
  });
});
