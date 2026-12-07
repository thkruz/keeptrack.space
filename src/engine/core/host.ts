/**
 * Engine-owned handles to the host application.
 *
 * The engine does not import the app. The app binds the DOM root it renders into and the running
 * engine here when it creates them (embed builds bind a different root), and the engine reads them
 * back. Before the host binds anything the getters return undefined, as the old fields did.
 */

/** Minimal surface of the running engine that engine code pauses and resumes. */
export interface PausableEngine {
  pause(): void;
  resume(): void;
}

let containerRoot: HTMLDivElement | undefined;
let activeEngine: PausableEngine | undefined;

/** Bind (or clear) the element the app renders into. */
export function setContainerRoot(root: HTMLDivElement | undefined): void {
  containerRoot = root;
}

/** The element the app renders into, or undefined before the host binds it. */
export function getContainerRoot(): HTMLDivElement | undefined {
  return containerRoot;
}

/** Bind (or clear) the running engine. */
export function setActiveEngine(engine: PausableEngine | undefined): void {
  activeEngine = engine;
}

/** The running engine, or undefined before the host binds it. */
export function getActiveEngine(): PausableEngine | undefined {
  return activeEngine;
}
