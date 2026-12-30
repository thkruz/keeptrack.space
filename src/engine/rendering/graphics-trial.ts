/**
 * An optional effect with heavy shaders can crash the graphics driver while it warms up. Such an effect starts a trial
 * and ends it once it has drawn for a while. After a crash during a trial, the next load in this tab leaves the effect
 * out and keeps the graphics API; only a crash without one turns WebGPU off.
 */
const FAILED_KEY = 'kt-graphics-trials-failed';

const running = new Set<string>();
/** Trials that failed since this page was loaded. The crash that follows one is most likely its work. */
const failedNow = new Set<string>();

const readFailed = (): string[] => {
  try {
    return (sessionStorage.getItem(FAILED_KEY) ?? '').split(',').filter(Boolean);
  } catch {
    return [];
  }
};

const writeFailed = (names: string[]): void => {
  try {
    if (names.length > 0) {
      sessionStorage.setItem(FAILED_KEY, names.join(','));
    } else {
      sessionStorage.removeItem(FAILED_KEY);
    }
  } catch {
    // Without storage the next load tries every effect again.
  }
};

/** Whether the effect failed in this tab, in this page or an earlier one */
export const hasGraphicsTrialFailed = (name: string): boolean => failedNow.has(name) || readFailed().includes(name);

export const startGraphicsTrial = (name: string): void => {
  running.add(name);
};

/** The effect was switched off before it proved itself. That says nothing about it. */
export const cancelGraphicsTrial = (name: string): void => {
  running.delete(name);
};

/** The effect works. An older failure no longer counts. */
export const passGraphicsTrial = (name: string): void => {
  running.delete(name);
  failedNow.delete(name);
  writeFailed(readFailed().filter((n) => n !== name));
};

/** The effect does not work here: later loads in this tab leave it out. */
export const failGraphicsTrial = (name: string): void => {
  running.delete(name);
  failedNow.add(name);
  writeFailed([...new Set([...readFailed(), name])]);
};

/** The graphics device was lost. True when an effect on trial explains it, so that WebGPU itself gets another chance. */
export const blameGraphicsTrials = (): boolean => {
  for (const name of [...running]) {
    failGraphicsTrial(name);
  }

  return failedNow.size > 0;
};

/** Test hook: a new page load. */
export const resetGraphicsTrialsForTest = (): void => {
  running.clear();
  failedNow.clear();
};
