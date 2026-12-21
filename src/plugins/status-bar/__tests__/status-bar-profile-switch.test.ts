import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { applyAccountKeys } from '@app/engine/persistence/account-key-appliers';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { StatusBar } from '@app/plugins/status-bar/status-bar';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('StatusBar applied across a profile switch', () => {
  let plugin: StatusBar;

  beforeEach(() => {
    setupStandardEnvironment();
    StatusBar.resetForTests();
    localStorage.clear();
    document.getElementById('status-bar')?.remove();
    plugin = new StatusBar();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.restoreAllMocks();
  });

  it('takes a stored hidden state and hidden items, then the defaults (shown, nothing hidden) when none is stored', () => {
    const getItem = vi.spyOn(PersistenceManager.getInstance(), 'getItem');

    getItem.mockImplementation((key) => (key === StorageKey.STATUS_BAR_VISIBLE ? 'false' : key === StorageKey.STATUS_BAR_HIDDEN_ITEMS ? '["a-item"]' : null));
    applyAccountKeys([StorageKey.STATUS_BAR_VISIBLE, StorageKey.STATUS_BAR_HIDDEN_ITEMS]);
    expect(plugin.isVisible).toBe(false);
    expect(plugin.hiddenItemIds).toEqual(['a-item']);

    getItem.mockReturnValue(null);
    applyAccountKeys([StorageKey.STATUS_BAR_VISIBLE, StorageKey.STATUS_BAR_HIDDEN_ITEMS]);
    expect(plugin.isVisible).toBe(true);
    expect(plugin.hiddenItemIds).toEqual([]);
  });
});
