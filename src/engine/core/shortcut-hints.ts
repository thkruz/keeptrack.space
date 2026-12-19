import '../ui/shortcut-hint.css';
import { registerAccountKeyApplier } from '../persistence/account-key-appliers';
import { StorageKey } from '../persistence/storage-key';
import { KeyboardShortcutRegistry } from './keyboard-shortcut-registry';
import { ShortcutOverrides } from './shortcut-overrides';

/** Attribute on a hint element naming the plugin whose shortcut it shows. */
export const SHORTCUT_HINT_ATTR = 'data-shortcut-plugin';
/** Attribute on a tooltip host: the plugin whose combo is appended to `data-shortcut-tooltip-base`. */
const TOOLTIP_PLUGIN_ATTR = 'data-shortcut-tooltip-plugin';
const TOOLTIP_BASE_ATTR = 'data-shortcut-tooltip-base';

const escapeHtml_ = (text: string): string => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');

/**
 * The combo (as the user has it bound, including rebinds) of the first shortcut a plugin
 * registered, e.g. "Shift+A"; undefined when the plugin has none.
 */
export const getPluginShortcutText = (pluginId: string): string | undefined => {
  const entry = KeyboardShortcutRegistry.getAll().find((e) => e.pluginId === pluginId);

  return entry ? KeyboardShortcutRegistry.formatShortcut(entry.shortcut) : undefined;
};

/**
 * HTML for a muted, right-aligned key hint (empty string when the plugin has no shortcut).
 * The element is tracked by `refreshShortcutHints` so a rebind updates it in place.
 */
export const shortcutHintHtml = (pluginId: string, extraClass = ''): string => {
  const text = getPluginShortcutText(pluginId);

  if (!text) {
    return '';
  }

  return `<kbd class="kt-shortcut-hint ${extraClass}" ${SHORTCUT_HINT_ATTR}="${escapeHtml_(pluginId)}">${escapeHtml_(text)}</kbd>`;
};

/** Tooltip text with the plugin's combo appended: "Label (Shift+A)". */
export const tooltipWithShortcut = (label: string, pluginId: string): string => {
  const text = getPluginShortcutText(pluginId);

  return text ? `${label} (${text})` : label;
};

/**
 * Re-reads every tracked hint under `root`. Runs only when a binding changes (never per frame).
 * A hint whose plugin no longer has a shortcut is hidden rather than removed so a later rebind can show it again.
 */
export const refreshShortcutHints = (root: ParentNode = document): void => {
  for (const el of root.querySelectorAll<HTMLElement>(`[${SHORTCUT_HINT_ATTR}]`)) {
    const text = getPluginShortcutText(el.getAttribute(SHORTCUT_HINT_ATTR) ?? '');

    el.hidden = !text;
    if (text && el.textContent !== text) {
      el.textContent = text;
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>(`[${TOOLTIP_PLUGIN_ATTR}]`)) {
    el.setAttribute('kt-tooltip', tooltipWithShortcut(el.getAttribute(TOOLTIP_BASE_ATTR) ?? '', el.getAttribute(TOOLTIP_PLUGIN_ATTR) ?? ''));
  }
};

/** Mark `el` so its `kt-tooltip` shows `label` plus the plugin's combo and follows rebinds. */
export const bindShortcutTooltip = (el: HTMLElement, label: string, pluginId: string): void => {
  el.setAttribute(TOOLTIP_PLUGIN_ATTR, pluginId);
  el.setAttribute(TOOLTIP_BASE_ATTR, label);
  el.setAttribute('kt-tooltip', tooltipWithShortcut(label, pluginId));
};

/** Refresh hints after an account sync rewrites the overrides. Exported so tests can re-subscribe after the bus is cleared. */
export const subscribeRemoteShortcutRefresh = (): void => {
  // The override map is read from the shown profile's stored value on every lookup (null: no overrides); its listeners (the hints, an open editor) refresh
  registerAccountKeyApplier(StorageKey.SHORTCUT_OVERRIDES, () => ShortcutOverrides.notifyStoredChange());
};

/** Subscribes the document to binding changes once; safe to call repeatedly. */
let isWired_ = false;

export const wireShortcutHintRefresh = (): void => {
  if (isWired_) {
    return;
  }
  isWired_ = true;
  ShortcutOverrides.onChange(() => refreshShortcutHints());
  // Overrides can also change from outside the editor: an account sync, or another tab's storage write.
  subscribeRemoteShortcutRefresh();
  globalThis.addEventListener?.('storage', (e: StorageEvent) => {
    if (e.key === null || e.key === StorageKey.SHORTCUT_OVERRIDES) {
      ShortcutOverrides.notifyStoredChange();
    }
  });
};

wireShortcutHintRefresh();
