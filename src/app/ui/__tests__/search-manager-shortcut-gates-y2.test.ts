/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private SearchManager members. */
import { SearchManager } from '@app/app/ui/search-manager';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SearchManager keyboard shortcut (gates y2)', () => {
  let searchManager: SearchManager;
  let callback: () => void;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '<div id="search-holder"></div><input id="search" /><div id="search-results"></div>';
    vi.spyOn(KeyboardShortcutRegistry, 'register').mockImplementation(((_id: string, shortcuts: { callback: () => void }[]) => {
      callback = shortcuts[0].callback;

      return shortcuts;
    }) as never);
    searchManager = new SearchManager();
    searchManager['setupKeyboardShortcut_']();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('registers the F chord without Ctrl under the SearchManager id', () => {
    const [id, shortcuts] = vi.mocked(KeyboardShortcutRegistry.register).mock.calls[0];

    expect(id).toBe('SearchManager');
    expect(shortcuts[0]).toMatchObject({ key: 'F', ctrl: false });
  });

  it('opens the search box, focuses it and swallows the chord letter', () => {
    const toggle = vi.spyOn(searchManager, 'toggleSearch').mockImplementation(() => {
      searchManager.isSearchOpen = true;
    });
    const input = document.getElementById('search') as HTMLInputElement;
    const swallow = vi.spyOn(SearchManager as never, 'swallowChordCharacter_' as never).mockImplementation(() => undefined as never);

    callback();

    expect(toggle).toHaveBeenCalledTimes(1);
    expect(swallow).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);
  });

  it('re-focuses the box after the delay when focus was lost', () => {
    vi.spyOn(searchManager, 'toggleSearch').mockImplementation(() => {
      searchManager.isSearchOpen = true;
    });
    const input = document.getElementById('search') as HTMLInputElement;

    callback();
    input.blur();
    vi.advanceTimersByTime(250);

    expect(document.activeElement).toBe(input);
  });

  it('does not focus anything when the toggle closes the box', () => {
    vi.spyOn(searchManager, 'toggleSearch').mockImplementation(() => {
      searchManager.isSearchOpen = false;
    });
    const input = document.getElementById('search') as HTMLInputElement;

    callback();
    vi.advanceTimersByTime(250);

    expect(document.activeElement).not.toBe(input);
  });
});
