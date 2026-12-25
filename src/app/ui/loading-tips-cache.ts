import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import i18next from 'i18next';

interface StoredTips {
  /** What the tips depend on: app version, language and enabled plugins. */
  for: string;
  tips: string[];
}

/**
 * The shortcut tips of the last visit. No plugin has registered a shortcut when the loading screen first draws, and the
 * hint must not change after that, so each visit stores its tips for the next one. Tips saved under another version,
 * language or set of enabled plugins are ignored: they could name a key that does nothing now.
 */
export class LoadingTipsCache {
  /** Everything the stored tips depend on, as one comparable string. */
  static fingerprint(): string {
    const enabled = Object.entries(settingsManager.plugins ?? {})
      .filter(([, config]) => (config as { enabled?: boolean } | undefined)?.enabled)
      .map(([id]) => id)
      .sort((a, b) => a.localeCompare(b));

    return [__VERSION__, __EDITION__, i18next.language, ...enabled].join('|');
  }

  static load(fingerprint: string): string[] {
    // A phone or tablet has no keys to press.
    if (globalThis.matchMedia?.('(hover: none)')?.matches) {
      return [];
    }

    try {
      const stored = JSON.parse(PersistenceManager.getInstance().getItem(StorageKey.LOADING_TIPS) ?? 'null') as StoredTips | null;

      if (stored?.for !== fingerprint || !Array.isArray(stored.tips)) {
        return [];
      }

      return stored.tips.filter((tip) => typeof tip === 'string' && tip.length > 0);
    } catch {
      return []; // A corrupt value means no stored tips; the next save replaces it.
    }
  }

  static save(fingerprint: string, tips: string[]): void {
    PersistenceManager.getInstance().saveItem(StorageKey.LOADING_TIPS, JSON.stringify({ for: fingerprint, tips } satisfies StoredTips));
  }
}
