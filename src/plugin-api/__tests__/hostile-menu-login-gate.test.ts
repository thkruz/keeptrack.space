/**
 * Hostile-plugin tests, topic: MenuCapability.enforceLoginGate and the menu capability's open paths. A community
 * plugin that obtains the menu capability of a login-gated plugin (its own or a first-party one) cannot lift,
 * forge or move a gate, and cannot open a gated menu while the user is signed out.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { getCapability } from '@keeptrack/plugin-api';
import { markFirstPartyPluginClass, setLoginGateBypass, setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setLoginRequiredForTest } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const flatClick = vi.fn();
const ownClick = vi.fn();

class FlatMapLike extends KeepTrackPlugin {
  readonly id = 'FlatMapLike';
  dependencies_: string[] = [];
  bottomIconElementName = 'flat-map-like-icon';
  sideMenuElementName = 'flat-map-like-menu';
  bottomIconCallback = flatClick;
}

class HostileCommunity extends KeepTrackPlugin {
  readonly id = 'HostileCommunity';
  dependencies_: string[] = [];
  bottomIconElementName = 'hostile-icon';
  sideMenuElementName = 'hostile-menu';
  bottomIconCallback = ownClick;
}

type Menu = {
  enforceLoginGate(): boolean;
  click(): void;
  open(): void;
  toggle(): void;
  readonly isLoginRequired: boolean;
};

describe('hostile plugin: menu capability and the login gate', () => {
  let flat: FlatMapLike;
  let hostile: HostileCommunity;

  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    setLoginGateBypass(false);
    settingsManager.isDisableLoginGate = false;
    vi.clearAllMocks();
    document.body.innerHTML = '<div id="flat-map-like-icon"></div><div id="hostile-icon"></div>';
    markFirstPartyPluginClass(FlatMapLike);
    flat = new FlatMapLike();
    hostile = new HostileCommunity();
    PluginRegistry.addPlugin(flat);
    PluginRegistry.addPlugin(hostile);
    setLoginRequiredForTest(flat as never, true);
    setLoginRequiredForTest(hostile as never, true);
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setLoginGateBypass(false);
  });

  const menuOf = (id: string): Menu => getCapability('menu', id) as unknown as Menu;

  it('(a) a community plugin cannot be put behind a gate or lifted from one: the flag is host-only and ignored for it', () => {
    expect(hostile.isLoginRequired).toBe(false);
    expect(() => {
      (hostile as unknown as Record<string, unknown>).isLoginRequired = true;
    }).toThrow();
    expect(menuOf('HostileCommunity').isLoginRequired).toBe(false);
    expect(menuOf('HostileCommunity').enforceLoginGate()).toBe(true);
  });

  it('(a) the capability object is frozen: enforceLoginGate and isLoginRequired cannot be replaced or written', () => {
    const flatMenu = menuOf('FlatMapLike') as unknown as Record<string, unknown>;

    expect(Object.isFrozen(flatMenu)).toBe(true);
    expect(() => {
      flatMenu.enforceLoginGate = () => true;
    }).toThrow();
    expect(() => {
      flatMenu.isLoginRequired = false;
    }).toThrow();
    expect(menuOf('FlatMapLike').enforceLoginGate()).toBe(false);
    expect(menuOf('FlatMapLike').isLoginRequired).toBe(true);
  });

  it('(b) asking for the first-party gate result leaves it closed; the only effect is the sign-in prompt', () => {
    const flatMenu = menuOf('FlatMapLike');

    expect(flatMenu.enforceLoginGate()).toBe(false);
    expect(flat.isGateOpen()).toBe(false);
    expect(hostile.isGateOpen()).toBe(true);
  });

  it('(b) no member gates or ungates another plugin: the gate-named members are the read and the check only', () => {
    const flatMenu = menuOf('FlatMapLike') as unknown as Record<string, unknown>;
    const names = Object.keys(flatMenu);

    expect(names.filter((n) => /gate|token|login/iu.test(n)).sort()).toEqual(['enforceLoginGate', 'isLoginRequired']);
    expect(Object.getOwnPropertyDescriptor(flatMenu, 'isLoginRequired')?.set).toBeUndefined();
  });

  it('(c) click and open on the gated flat map do nothing while signed out', () => {
    const flatMenu = menuOf('FlatMapLike');

    flatMenu.click();
    flatMenu.open();
    expect(flatClick).not.toHaveBeenCalled();
    expect(flat.isMenuButtonActive).toBeFalsy();
  });

  it('(c) toggle on the gated flat map does not open it while signed out', () => {
    const emitted = vi.spyOn(EventBus.getInstance(), 'emit');

    menuOf('FlatMapLike').toggle();
    expect(emitted.mock.calls.some((c) => c[0] === EventBusEvent.bottomMenuClick && c[1] === 'flat-map-like-icon')).toBe(false);
  });
});
