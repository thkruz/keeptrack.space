/**
 * Buttons in the top menu bar's nav list. App features (layers, search) add their button here; the top menu plugin
 * attaches as the host that draws the list and contributes its own buttons. The plugin drawer reads the same list for
 * its utility footer. With no top menu attached the list is empty, so neither the bar nor the drawer shows the items.
 */
import { type Disposable, toDisposable } from '@app/engine/core/disposable';

/** One button in the top menu nav list. */
export interface TopMenuNavItem {
  /** DOM id of the button; the icon image gets the id with `-btn` replaced by `-icon`. */
  readonly id: string;
  /** Position in the list; lower comes first. */
  readonly order: number;
  /** Icon image URL. */
  readonly icon: string;
  /** Extra classes on the button. */
  readonly class?: string;
  /** Extra classes on the icon wrapper. */
  readonly classInner?: string;
  /** Tooltip text. */
  readonly tooltip: string;
}

const appItems_ = new Map<string, TopMenuNavItem>();
let hostItems_: (() => readonly TopMenuNavItem[]) | null = null;

/** Adds an app button to the nav list, replacing an earlier item with the same id. */
export function addTopMenuNavItem(item: TopMenuNavItem): void {
  appItems_.set(item.id, Object.freeze({ ...item }));
}

/**
 * Called by the top menu plugin. `ownItems` returns the plugin's own buttons and is read on every
 * {@link getTopMenuNavItems} call. Disposing the handle detaches the host, unless another host replaced it since.
 */
export function attachTopMenuNavHost(ownItems: () => readonly TopMenuNavItem[]): Disposable {
  hostItems_ = ownItems;

  return toDisposable(() => {
    if (hostItems_ === ownItems) {
      hostItems_ = null;
    }
  });
}

/** Every nav button sorted by order (frozen copies), or an empty list when no top menu is attached. */
export function getTopMenuNavItems(): readonly TopMenuNavItem[] {
  if (!hostItems_) {
    return Object.freeze([]);
  }

  const byId = new Map<string, TopMenuNavItem>();

  for (const item of hostItems_()) {
    byId.set(item.id, Object.freeze({ ...item }));
  }
  for (const [id, item] of appItems_) {
    byId.set(id, item);
  }

  return Object.freeze([...byId.values()].sort((a, b) => a.order - b.order));
}
