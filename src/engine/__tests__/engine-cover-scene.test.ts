import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ViewportManager } from '@app/engine/rendering/viewport-manager';
import { coverScene } from '@app/plugin-api/scene';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../engine';

describe('coverScene', () => {
  afterEach(() => vi.restoreAllMocks());

  it('stops the drawing, but not the events, until every page that hides the scene has closed', () => {
    const renderer = { sceneCovers: new Set<symbol>() };
    const emit = vi.fn();
    const engine = Object.assign(Object.create(Engine.prototype), { renderer, eventBus: { emit }, sendCameraDataToWorker_: vi.fn() }) as { draw_: (dt: number) => void };
    const renderAll = vi.spyOn(ViewportManager.getInstance(), 'renderAll').mockImplementation(() => undefined);

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(renderer as never);
    /** Whether a frame draws the scene. */
    const isDrawn = () => {
      renderAll.mockClear();
      emit.mockClear();
      engine.draw_(16);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.endOfDraw, 16);

      return renderAll.mock.calls.length > 0;
    };

    expect(isDrawn()).toBe(true);
    const [first, second] = [coverScene(), coverScene()];

    expect(isDrawn()).toBe(false);
    first();
    first();
    expect(isDrawn()).toBe(false);
    second();
    expect(isDrawn()).toBe(true);
  });
});
