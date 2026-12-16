/**
 * Slot the selected-object info box plugin fills when it loads. App and facade code reach the box through it, so they
 * never import the plugin class. While no box is attached every call site does nothing.
 */
import { type Disposable, toDisposable } from '@app/engine/core/disposable';

/** What the app needs from the selected-object info box. */
export interface SatInfoBoxHost {
  /** Adds a section to the box; call it during the box's `satInfoBoxInit` event. Lower `order` renders first. */
  addSection(section: { html: string | null; order: number }): void;
  /** Makes the header icon `<section id>-collapse` collapse and expand `section`. */
  wireCollapsibleSection(section: HTMLElement | null): void;
  /** Re-anchors the box above the search results list without showing it. */
  repositionForSearchResults(): void;
}

let host_: SatInfoBoxHost | null = null;

/** Called by the info box plugin. Disposing the handle detaches it, unless another host replaced it since. */
export function attachSatInfoBoxHost(host: SatInfoBoxHost): Disposable {
  host_ = host;

  return toDisposable(() => {
    if (host_ === host) {
      host_ = null;
    }
  });
}

/** The attached info box, or null when the plugin is not loaded. */
export function getSatInfoBoxHost(): SatInfoBoxHost | null {
  return host_;
}
