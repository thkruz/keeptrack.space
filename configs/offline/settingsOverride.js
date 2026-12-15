/*
 * Offline build.
 *
 * Runs with no network at all, so nothing here may start a request to a KeepTrack host.
 * offlineMode is turned on by the profile itself, not by the ?offline URL parameter, so a
 * plain URL gives the same behaviour (a plain URL used to make 10 external attempts).
 *
 * The satellite catalog is whatever the user imports; the bundled /tle files are the default.
 */
const settingsOverride = {
  offlineMode: true,

  /*
   * Sign-in needs the network, so a login gate can never be passed here. Without this the
   * offline build's own catalog import (Catalog Management) opens a "Sign in" dialog that
   * cannot be completed. The companion and embed builds make the same choice.
   */
  isDisableLoginGate: true,
  dataSources: {
    tle: '/tle/tle.json',
    vimpel: '/tle/vimpel.json',
  },

  plugins: {
    /*
     * The star and constellation data live on r2.keeptrack.space only; they are not in the
     * repository, so they cannot be bundled here. With no data the plugin can only show two
     * failure toasts at boot, so the feature is off in this build instead.
     */
    StarsPlugin: { enabled: false },
  },
};

// Expose these to the console
window.settingsOverride = settingsOverride;
