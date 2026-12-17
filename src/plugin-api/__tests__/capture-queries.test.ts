import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { isScreenshotCanvasResizing, isSquareScreenshotRequested } from '@keeptrack/plugin-api';
import { afterEach, describe, expect, it } from 'vitest';

describe('screenshot hook queries', () => {
  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
  });

  it('is false with no listener and true once a listener reports it', () => {
    expect(isScreenshotCanvasResizing()).toBe(false);
    expect(isSquareScreenshotRequested()).toBe(false);

    const bus = EventBus.getInstance();

    bus.on(EventBusEvent.altCanvasResize, () => true);
    bus.on(EventBusEvent.screenshotShouldCropSquare, () => false);
    bus.on(EventBusEvent.screenshotShouldCropSquare, () => true);

    expect(isScreenshotCanvasResizing()).toBe(true);
    expect(isSquareScreenshotRequested()).toBe(true);
  });
});
