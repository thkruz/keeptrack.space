/**
 * Public index of the sensor plugin: the only module other plugins may import from this folder (Plugin API boundary
 * rule). Saved-site activation belongs to the sensor plugin; the Sensor List drives its saved-site rows through it.
 */
export { activateSavedSite, deactivateSavedSite, getSavedSiteRows, makeSavedSiteCurrent } from './saved-site-activation';
