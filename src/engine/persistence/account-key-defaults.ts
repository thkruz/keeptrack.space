import type { StorageKey } from './storage-key';

/*
 * The raw value each Account key shows when a profile stores nothing for it, where the app knows it (recorded at boot,
 * before a stored value loads). Kept apart from the applier registry so the persistence manager can read it without
 * importing the registry, which imports the manager.
 */
const recordedDefaults_ = new Map<StorageKey, string | null>();

/** Record the value a key shows when a profile stores nothing for it. */
export const recordAccountKeyDefault = (key: StorageKey, raw: string | null): void => {
  recordedDefaults_.set(key, raw);
};

/** The recorded default of a key, or null when none was recorded. */
export const getAccountKeyDefault = (key: StorageKey): string | null => recordedDefaults_.get(key) ?? null;

/**
 * True when `raw` is what the key shows with nothing stored: null, or equal to a recorded default. A value equal to the
 * default is not a choice the user made, so it is not stored where nothing is stored and never seeds a profile.
 */
export const isAccountKeyDefault = (key: StorageKey, raw: string | null): boolean => raw === null || (recordedDefaults_.has(key) && recordedDefaults_.get(key) === raw);

/** For tests. */
export const resetAccountKeyDefaults = (): void => {
  recordedDefaults_.clear();
};

/** Every recorded default, by key (keys whose default was never recorded are absent). */
export const getRecordedAccountKeyDefaults = (): Record<string, string | null> => Object.fromEntries(recordedDefaults_);
