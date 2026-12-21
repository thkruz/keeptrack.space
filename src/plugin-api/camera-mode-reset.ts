/**
 * Test-environment reset for the camera-mode registry (`./camera-modes`). Not part of the plugin contract and not
 * re-exported by the facade: the registry is module state, and test files create and init plugin instances without
 * destroying them, so `setupStandardEnvironment` disposes every live registration before the next test.
 */
const resetters_: (() => void)[] = [];

/** Called once by `./camera-modes` to hand over its reset. */
export function onCameraModeReset(reset: () => void): void {
  resetters_.push(reset);
}

/** Disposes every live camera mode and camera input source. */
export function resetCameraModes(): void {
  for (const reset of resetters_) {
    reset();
  }
}
