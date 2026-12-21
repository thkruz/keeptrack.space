/**
 * Public index of the simulation-cleaners plugin: the only module other plugins may import from this folder (Plugin API
 * boundary rule). A plugin that adds simulated objects registers the built-in cleaners and offers the confirm-and-clear
 * command through these.
 */
export { registerBuiltInSimulationCleaners } from './builtin-cleaners';
export { confirmAndClearAllSimulations } from './clear-all-simulations';
