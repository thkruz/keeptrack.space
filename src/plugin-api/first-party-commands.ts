/**
 * Plugin API 2.0 first-party commands for user-owned host state: the keyboard shortcut overrides and the notification
 * history. Each takes the caller's scope (`this.scope_`) and acts only for a scope the host minted for a loaded
 * first-party plugin (the shortcut editor, the notification history panel), because each one changes or erases what the
 * user set up for every plugin. A community plugin's scope, a hand-made scope and a destroyed plugin's scope throw
 * {@link PluginApiUnavailableError} and change nothing. The stores themselves stay host-only; the public views
 * (`ShortcutOverrides`, `NotificationHistoryStore`) keep their read and subscribe members.
 */
import { Tooltips as HostTooltips } from '@app/app/ui/tooltips';
import { KeyboardShortcutRegistry, type RegisteredShortcut } from '@app/engine/core/keyboard-shortcut-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { applyOverride, ShortcutOverrides as HostShortcutOverrides, isModifierKey } from '@app/engine/core/shortcut-overrides';
import { enforceLoginGatesAfterNextUpdate } from '@app/engine/plugins/core/login-gate-enforcer';
import type { PluginScope } from '@app/engine/plugins/plugin-scope';
import { SimulationCleaners as HostSimulationCleaners } from '@app/engine/simulation/simulation-cleaners';
import { NotificationHistoryStore as HostNotificationHistoryStore } from '@app/engine/ui/notification-history-store';
import { settingsManager } from '@app/settings/settings';
import { requireCommandOwner } from './command-owners';

const SHORTCUT_ID_MAX_LENGTH_ = 200;
const SHORTCUT_KEY_MAX_LENGTH_ = 32;

const requireShortcutId_ = (id: unknown, fn: string): string => {
  if (typeof id !== 'string' || id.length === 0 || id.length > SHORTCUT_ID_MAX_LENGTH_) {
    throw new TypeError(`${fn}: id must be a non-empty string of at most ${SHORTCUT_ID_MAX_LENGTH_} characters`);
  }

  return id;
};

/** The registered, rebindable shortcut with this id; info-only entries are dispatched elsewhere and cannot be rebound. */
const findRebindable_ = (id: string): RegisteredShortcut | null => KeyboardShortcutRegistry.getAllForDisplay().find((entry) => entry.id === id && !entry.isInfoOnly) ?? null;

/**
 * Binds the registered shortcut `id` to a new key combination and persists it. The id must belong to a registered,
 * rebindable shortcut, the key may not be a bare modifier, and the new combination may not be taken by another shortcut,
 * including the keys the host reserves for bindings it dispatches itself (info-only shortcuts).
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 * @throws TypeError when `id` or `binding` is malformed.
 * @throws RangeError when `id` is not a registered rebindable shortcut, the key is a bare modifier or the combination is
 * already taken; nothing is written.
 */
export function setShortcutOverride(scope: PluginScope, id: string, binding: Readonly<{ key: string; code?: string; ctrl: boolean; shift: boolean; alt: boolean }>): void {
  const fn = 'setShortcutOverride' as const;

  requireCommandOwner(scope, fn);
  const checkedId = requireShortcutId_(id, fn);
  const b = binding as Record<string, unknown> | null;

  if (
    typeof b !== 'object' ||
    b === null ||
    typeof b.key !== 'string' ||
    b.key.length === 0 ||
    b.key.length > SHORTCUT_KEY_MAX_LENGTH_ ||
    (b.code !== undefined && (typeof b.code !== 'string' || b.code.length > SHORTCUT_KEY_MAX_LENGTH_))
  ) {
    throw new TypeError(`${fn}: binding needs a key of 1 to ${SHORTCUT_KEY_MAX_LENGTH_} characters and an optional string code no longer than that`);
  }
  if (typeof b.ctrl !== 'boolean' || typeof b.shift !== 'boolean' || typeof b.alt !== 'boolean') {
    throw new TypeError(`${fn}: binding.ctrl, binding.shift and binding.alt must be booleans`);
  }
  const override = {
    key: b.key,
    ...(b.code === undefined ? {} : { code: b.code as string }),
    ctrl: b.ctrl,
    shift: b.shift,
    alt: b.alt,
  };
  const target = findRebindable_(checkedId);

  if (!target) {
    throw new RangeError(`${fn}: ${checkedId} is not a registered shortcut that can be rebound`);
  }
  if (isModifierKey(override.key)) {
    throw new RangeError(`${fn}: ${override.key} is a modifier and cannot be bound alone`);
  }
  const owner = KeyboardShortcutRegistry.findOwner(applyOverride(target.defaultShortcut ?? target.shortcut, override), checkedId);

  if (owner) {
    throw new RangeError(`${fn}: the combination is already used by ${owner.id ?? owner.pluginId}`);
  }
  HostShortcutOverrides.set(checkedId, override);
}

/**
 * Puts the shortcut `id` back on its default binding. The id must belong to a registered shortcut or carry a stored
 * override (a binding left behind by a plugin that is no longer loaded).
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 * @throws TypeError when `id` is malformed.
 * @throws RangeError when `id` is neither registered nor overridden.
 */
export function resetShortcutOverride(scope: PluginScope, id: string): void {
  const fn = 'resetShortcutOverride' as const;

  requireCommandOwner(scope, fn);
  const checkedId = requireShortcutId_(id, fn);

  if (!findRebindable_(checkedId) && !HostShortcutOverrides.get(checkedId)) {
    throw new RangeError(`${fn}: ${checkedId} is not a registered or overridden shortcut`);
  }
  HostShortcutOverrides.reset(checkedId);
}

/**
 * Puts every shortcut back on its default binding.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 */
export function resetAllShortcutOverrides(scope: PluginScope): void {
  requireCommandOwner(scope, 'resetAllShortcutOverrides');
  HostShortcutOverrides.resetAll();
}

/**
 * Marks every notification in the history as read (the unread badge goes to zero).
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 */
export function markAllNotificationsRead(scope: PluginScope): void {
  requireCommandOwner(scope, 'markAllNotificationsRead');
  HostNotificationHistoryStore.markAllRead();
}

/**
 * Empties the notification history.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 */
export function clearNotificationHistory(scope: PluginScope): void {
  requireCommandOwner(scope, 'clearNotificationHistory');
  HostNotificationHistoryStore.clear();
}

/** What one simulation cleaner removed during {@link clearAllSimulations}. */
export interface SimulationClearCount {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

/**
 * Runs every registered simulation cleaner (`SimulationCleaners.register`): the user's "Clear all simulations" action,
 * which removes state other plugins created. Returns a frozen list of what each cleaner removed.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table); no cleaner runs.
 */
export function clearAllSimulations(scope: PluginScope): readonly SimulationClearCount[] {
  requireCommandOwner(scope, 'clearAllSimulations');

  return Object.freeze(HostSimulationCleaners.clearAll().map((r) => Object.freeze({ id: r.id, label: r.label, count: r.count })));
}

/**
 * Switches the renderer's picking diagnostics for the debug panel: `mobile` routes picking through the mobile path,
 * `overlay` draws the dot picking buffer on screen. A key left out keeps its current value.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 * @throws TypeError when `options` is not an object or a given value is not a boolean; nothing changes.
 */
export function setDebugPicking(scope: PluginScope, options: Readonly<{ mobile?: boolean; overlay?: boolean }>): void {
  requireCommandOwner(scope, 'setDebugPicking');
  const o = options as Record<string, unknown> | null;

  if (typeof o !== 'object' || o === null || (o.mobile !== undefined && typeof o.mobile !== 'boolean') || (o.overlay !== undefined && typeof o.overlay !== 'boolean')) {
    throw new TypeError('setDebugPicking: options.mobile and options.overlay must be booleans when given');
  }
  if (typeof o.mobile === 'boolean') {
    settingsManager.debugMobilePicking = o.mobile;
  }
  if (typeof o.overlay === 'boolean') {
    ServiceLocator.getDotsManager().debugShowPicking = o.overlay;
  }
}

/**
 * Starts the shared tooltip layer (document listeners and the bubble element) and ties its teardown to `scope`: when the
 * calling plugin is destroyed, the layer is removed. Calling it again while the layer runs does nothing. Every plugin
 * attaches tooltips through the public `Tooltips` view.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 */
export function startTooltips(scope: PluginScope): void {
  requireCommandOwner(scope, 'startTooltips');
  HostTooltips.getInstance().install();
  scope.track(() => HostTooltips.reset());
}

/**
 * Applies the login gates again, now and after the next update tick: every login-gated plugin the user may not use is
 * closed, and with `notify: true` the login prompt is shown. It only closes and prompts; it never opens or unlocks
 * anything. A scenario restore calls it because restoring sets view state without the drawer's gate check.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 * @throws TypeError when `options.notify` is given and is not a boolean.
 */
export function reapplyLoginGates(scope: PluginScope, options: Readonly<{ notify?: boolean }> = {}): void {
  requireCommandOwner(scope, 'reapplyLoginGates');
  const notify = (options as { notify?: unknown } | null)?.notify;

  if (notify !== undefined && typeof notify !== 'boolean') {
    throw new TypeError('reapplyLoginGates: options.notify must be a boolean');
  }
  enforceLoginGatesAfterNextUpdate({ isNotify: notify === true });
}
