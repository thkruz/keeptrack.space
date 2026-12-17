/**
 * Public views of host singletons and static registries. A view lists the members a plugin may use and forwards each
 * read and call to the host at the moment it happens. It has no setter, no reset and no restore, and it is frozen, so a
 * plugin can neither replace nor clear what the host or other plugins own. The real classes are on
 * `@keeptrack/plugin-api/internal` for the built-in plugins that run the host side of the feature.
 */
import { SatSelection as HostSatSelection } from '@app/app/ui/sat-selection';
import { Tooltips as HostTooltips } from '@app/app/ui/tooltips';
import { ShortcutOverrides as HostShortcutOverrides } from '@app/engine/core/shortcut-overrides';
import { SimulationCleaners as HostSimulationCleaners } from '@app/engine/simulation/simulation-cleaners';
import { NotificationHistoryStore as HostNotificationHistoryStore } from '@app/engine/ui/notification-history-store';

/** A frozen, getter-only object whose members forward to `resolve()` on every access. */
export function memberView<T extends object, K extends keyof T>(resolve: () => T, keys: readonly K[]): Readonly<Pick<T, K>> {
  const view = Object.create(null) as Record<PropertyKey, unknown>;

  for (const key of keys) {
    Object.defineProperty(view, key, {
      enumerable: true,
      get() {
        const host = resolve();
        const value = host[key];

        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(host) : value;
      },
    });
  }

  return Object.freeze(view) as Readonly<Pick<T, K>>;
}

const assertId_ = (name: string, id: number): void => {
  if (!Number.isInteger(id) || id < -1) {
    throw new TypeError(`${name}: an object id (an integer, -1 for none) is required`);
  }
};

/** What a plugin may do with the selection: read it and ask for a change. The host resets and re-initialises it. */
export type SatSelectionView = Readonly<
  Pick<
    HostSatSelection,
    | 'getSelectedSat'
    | 'lastSatCameraType'
    | 'lastSelected'
    | 'primarySatCovMatrix'
    | 'primarySatObj'
    | 'recalculateCovarianceBubbles'
    | 'secondarySat'
    | 'secondarySatCovMatrix'
    | 'secondarySatObj'
    | 'selectedSat'
    | 'selectNext'
    | 'selectPrev'
    | 'switchPrimarySecondary'
  >
> & {
  select: HostSatSelection['select'];
  setSecondary: HostSatSelection['setSecondary'];
};

const satSelectionKeys_ = [
  'getSelectedSat',
  'lastSatCameraType',
  'lastSelected',
  'primarySatCovMatrix',
  'primarySatObj',
  'recalculateCovarianceBubbles',
  'secondarySat',
  'secondarySatCovMatrix',
  'secondarySatObj',
  'selectedSat',
  'selectNext',
  'selectPrev',
  'switchPrimarySecondary',
] as const;

const satSelectionBase_ = memberView(() => HostSatSelection.getInstance(), satSelectionKeys_);
const satSelectionView_: SatSelectionView = Object.freeze(
  Object.create(satSelectionBase_, {
    select: {
      enumerable: true,
      value: (satId: number, opts?: Parameters<HostSatSelection['select']>[1]): void => {
        assertId_('SatSelection.select', satId);
        HostSatSelection.getInstance().select(satId, opts);
      },
    },
    setSecondary: {
      enumerable: true,
      value: (id: number, opts?: Parameters<HostSatSelection['setSecondary']>[1]): void => {
        assertId_('SatSelection.setSecondary', id);
        HostSatSelection.getInstance().setSecondary(id, opts);
      },
    },
  })
) as SatSelectionView;

export type SatSelection = SatSelectionView;

/** The app's selection logic: routes selection by object type, moves the camera, highlights the dot. */
export const SatSelection: Readonly<{ getInstance(): SatSelectionView }> = Object.freeze({ getInstance: () => satSelectionView_ });

const tooltipKeys_ = ['createTooltip', 'hideTooltip', 'refreshTooltip', 'showTooltip', 'tapAttr', 'tooltipTag'] as const;

/** What a plugin may do with tooltips: attach, show, hide and refresh them. The host installs and resets the engine. */
export type TooltipsView = Readonly<Pick<HostTooltips, (typeof tooltipKeys_)[number]>>;
const tooltipsView_: TooltipsView = memberView(() => HostTooltips.getInstance(), tooltipKeys_);

/** Tooltip engine. */
export const Tooltips: Readonly<{ getInstance(): TooltipsView }> = Object.freeze({ getInstance: () => tooltipsView_ });

/** Registry of cleaners that "clear all simulations" runs. A plugin registers one and drops it through the returned `Disposable`. */
export const SimulationCleaners: Readonly<Pick<typeof HostSimulationCleaners, 'register' | 'has' | 'labelOf' | 'getActive' | 'totalCount'>> = memberView(
  () => HostSimulationCleaners,
  ['register', 'has', 'labelOf', 'getActive', 'totalCount'] as const
);

/** Keyboard-shortcut overrides the user saved: read them and listen for changes. The shortcut editor writes them. */
export const ShortcutOverrides: Readonly<Pick<typeof HostShortcutOverrides, 'onChange' | 'getAll' | 'get'>> = memberView(() => HostShortcutOverrides, [
  'onChange',
  'getAll',
  'get',
] as const);

/** The notification history: read it, record an entry, listen. The history plugin clears and marks it. */
export const NotificationHistoryStore: Readonly<Pick<typeof HostNotificationHistoryStore, 'limit' | 'unreadCount' | 'getEntries' | 'record' | 'subscribe'>> = memberView(
  () => HostNotificationHistoryStore,
  ['limit', 'unreadCount', 'getEntries', 'record', 'subscribe'] as const
);
