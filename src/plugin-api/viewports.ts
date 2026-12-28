/**
 * Read-only view of the viewport manager for plugins (Plugin API 2.0).
 *
 * The engine's ViewportManager hands out its Viewport objects, and each one holds a mutable
 * Camera. Plugins get this narrower interface instead: pane ids and rectangles, the layout,
 * and the commands that change the layout. No camera instance is reachable through it.
 */

import type { CameraType } from '@app/engine/camera/camera-type';
import { ViewportManager as ViewportManagerImpl } from '@app/engine/rendering/viewport-manager';
import type { CameraViewportRect, LayoutInsets, ViewportLayout } from './rendering-types';

/** One render pane, without its camera. */
export interface ViewportPaneView {
  readonly id: string;
  readonly rect: Readonly<CameraViewportRect>;
  readonly isVisible: boolean;
}

/** What a plugin may read and change on the viewport layout. */
export interface ViewportControl {
  readonly viewports: readonly ViewportPaneView[];
  readonly layout: ViewportLayout;
  /** Main/secondary split; the setter clamps to the allowed range. */
  splitFraction: number;
  /** Drawing-buffer pixels kept free of panes by UI chrome. Assign a new object to change them. */
  insets: Readonly<LayoutInsets>;
  readonly focusedViewportId: string;
  getMainViewport(): ViewportPaneView | null;
  getSecondaryViewport(): ViewportPaneView | null;
  isMultiViewActive(): boolean;
  isCameraTypeActive(type: CameraType): boolean;
  setLayout(layout: ViewportLayout, opts?: { secondaryCameraType?: CameraType }): void;
  setSecondaryCameraType(type: CameraType): boolean;
}

/** Same call syntax as 1.x (`ViewportManager.getInstance()`), returning the narrowed view. */
export const ViewportManager: { readonly getInstance: () => ViewportControl } = Object.freeze({
  getInstance: (): ViewportControl => ViewportManagerImpl.getInstance(),
});

export type ViewportManager = ViewportControl;
