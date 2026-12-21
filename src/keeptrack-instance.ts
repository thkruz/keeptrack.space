import type { KeepTrack } from './keeptrack';

// Read boot state without loading or constructing the application.
export let currentKeepTrack: KeepTrack | undefined;

export function setCurrentKeepTrack(instance: KeepTrack): KeepTrack {
  currentKeepTrack = instance;

  return instance;
}
