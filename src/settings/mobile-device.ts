export function isMobileDevice(): boolean {
  const override = window.settingsOverride?.isForceMobileMode;

  if (typeof override === 'boolean') {
    return override;
  }

  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/iu.test(navigator.userAgent);
}
