/**
 * Public index of the missile plugin: the only module other plugins may import from this folder (Plugin API boundary
 * rule). The missile manager holds the launched missiles; the sensor info box reads launch data from it and the
 * simulation cleaners clear it.
 */
export { missileManager } from './missile-manager';
