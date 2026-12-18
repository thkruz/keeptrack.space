/**
 * Plugin API 2.0 first-party commands for user-owned host state: the keyboard shortcut overrides and the notification
 * history. Each takes the caller's scope (`this.scope_`) and acts only for a scope the host minted for a loaded
 * first-party plugin (the shortcut editor, the notification history panel), because each one changes or erases what the
 * user set up for every plugin. A community plugin's scope, a hand-made scope and a destroyed plugin's scope throw
 * {@link PluginApiUnavailableError} and change nothing. The stores themselves stay host-only; the public views
 * (`ShortcutOverrides`, `NotificationHistoryStore`) keep their read and subscribe members.
 */
import { ShortcutOverrides as HostShortcutOverrides } from '@app/engine/core/shortcut-overrides';
import { isLiveFirstPartyScope, type PluginScope } from '@app/engine/plugins/plugin-scope';
import { SimulationCleaners as HostSimulationCleaners } from '@app/engine/simulation/simulation-cleaners';
import { NotificationHistoryStore as HostNotificationHistoryStore } from '@app/engine/ui/notification-history-store';
import { PluginApiUnavailableError } from './catalog-commands';

const SHORTCUT_ID_MAX_LENGTH_ = 200;

const requireFirstParty_ = (scope: PluginScope, fn: string): void => {
  if (!isLiveFirstPartyScope(scope)) {
    throw new PluginApiUnavailableError(`${fn}: only a loaded first-party plugin may call this`);
  }
};

const requireShortcutId_ = (id: unknown, fn: string): string => {
  if (typeof id !== 'string' || id.length === 0 || id.length > SHORTCUT_ID_MAX_LENGTH_) {
    throw new TypeError(`${fn}: id must be a non-empty string of at most ${SHORTCUT_ID_MAX_LENGTH_} characters`);
  }

  return id;
};

/**
 * Binds the shortcut `id` to a new key combination and persists it. Conflicts are the caller's to check (the shortcut
 * editor does, against `KeyboardShortcutRegistry`).
 *
 * @throws PluginApiUnavailableError when the scope is not a live first-party plugin scope.
 * @throws TypeError when `id` or `binding` is malformed.
 */
export function setShortcutOverride(scope: PluginScope, id: string, binding: Readonly<{ key: string; code?: string; ctrl: boolean; shift: boolean; alt: boolean }>): void {
  const fn = 'setShortcutOverride';

  requireFirstParty_(scope, fn);
  const checkedId = requireShortcutId_(id, fn);
  const b = binding as Record<string, unknown> | null;

  if (typeof b !== 'object' || b === null || typeof b.key !== 'string' || b.key.length === 0 || (b.code !== undefined && typeof b.code !== 'string')) {
    throw new TypeError(`${fn}: binding needs a non-empty key and an optional string code`);
  }
  if (typeof b.ctrl !== 'boolean' || typeof b.shift !== 'boolean' || typeof b.alt !== 'boolean') {
    throw new TypeError(`${fn}: binding.ctrl, binding.shift and binding.alt must be booleans`);
  }
  HostShortcutOverrides.set(checkedId, {
    key: b.key,
    ...(b.code === undefined ? {} : { code: b.code as string }),
    ctrl: b.ctrl,
    shift: b.shift,
    alt: b.alt,
  });
}

/**
 * Puts the shortcut `id` back on its default binding.
 *
 * @throws PluginApiUnavailableError when the scope is not a live first-party plugin scope.
 * @throws TypeError when `id` is malformed.
 */
export function resetShortcutOverride(scope: PluginScope, id: string): void {
  requireFirstParty_(scope, 'resetShortcutOverride');
  HostShortcutOverrides.reset(requireShortcutId_(id, 'resetShortcutOverride'));
}

/**
 * Puts every shortcut back on its default binding.
 *
 * @throws PluginApiUnavailableError when the scope is not a live first-party plugin scope.
 */
export function resetAllShortcutOverrides(scope: PluginScope): void {
  requireFirstParty_(scope, 'resetAllShortcutOverrides');
  HostShortcutOverrides.resetAll();
}

/**
 * Marks every notification in the history as read (the unread badge goes to zero).
 *
 * @throws PluginApiUnavailableError when the scope is not a live first-party plugin scope.
 */
export function markAllNotificationsRead(scope: PluginScope): void {
  requireFirstParty_(scope, 'markAllNotificationsRead');
  HostNotificationHistoryStore.markAllRead();
}

/**
 * Empties the notification history.
 *
 * @throws PluginApiUnavailableError when the scope is not a live first-party plugin scope.
 */
export function clearNotificationHistory(scope: PluginScope): void {
  requireFirstParty_(scope, 'clearNotificationHistory');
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
 * @throws PluginApiUnavailableError when the scope is not a live first-party plugin scope; no cleaner runs.
 */
export function clearAllSimulations(scope: PluginScope): readonly SimulationClearCount[] {
  requireFirstParty_(scope, 'clearAllSimulations');

  return Object.freeze(HostSimulationCleaners.clearAll().map((r) => Object.freeze({ id: r.id, label: r.label, count: r.count })));
}
