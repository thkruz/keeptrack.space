import { rgbaArray } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { BaseObject } from '@ootk/src/main';

export class Planet extends BaseObject {
  color: rgbaArray = [0.0, 1.0, 0.0, 1.0];

  setHoverDotSize(_gl: WebGL2RenderingContext, size: number): void {
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    /*
     * The CPU-side array has to move with the GPU byte. It is what the hover system restores
     * a dot to when the cursor leaves it (`sizeData[id] = getSize(id)`), so writing only the
     * buffer meant one hover over a hidden moon put its dot back on screen for good.
     */
    if (dotsManagerInstance.sizeData && dotsManagerInstance.sizeData.length > Number(this.id)) {
      dotsManagerInstance.sizeData[Number(this.id)] = size;
    }

    dotsManagerInstance.edits.onStatusChanged();
  }

  /** PlanetMoon reasserts visibility after each color scheme recomputation. */
  setPickable(_gl: WebGL2RenderingContext, isPickable: boolean): void {
    const data = ServiceLocator.getColorSchemeManager()?.pickableData;
    const id = Number(this.id);

    if (data && id >= 0 && id < data.length) {
      data[id] = isPickable ? 1 : 0;
      ServiceLocator.getDotsManager()?.edits.onStatusChanged();
    }
  }

  protected serializeSpecific(): Record<string, unknown> {
    return {};
  }
}
