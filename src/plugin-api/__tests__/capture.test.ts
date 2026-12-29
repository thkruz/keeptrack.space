import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareMainViewCapture } from '../capture';

describe('prepareMainViewCapture', () => {
  let renderer: { domElement: { width: number; height: number }; threeHost: { setPane: ReturnType<typeof vi.fn> }; isCapturing: boolean };
  let scene: { worldShiftOverride: number[] | null };
  let dots: { inViewData: Int8Array; positionData: Float32Array };
  let emit: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    renderer = { domElement: { width: 800, height: 600 }, threeHost: { setPane: vi.fn() }, isCapturing: false };
    scene = { worldShiftOverride: [1, 2, 3] };
    dots = { inViewData: new Int8Array([1, 0]), positionData: new Float32Array([5, 6, 7]) };
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(renderer as never);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene as never);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    emit = vi.spyOn(EventBus.getInstance(), 'emit');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('begin enters capture mode once and dispose restores every piece, captureEnd last', () => {
    const capture = prepareMainViewCapture();

    capture.begin({ width: 100, height: 50 });
    expect(renderer.isCapturing).toBe(true);
    expect(renderer.domElement).toEqual({ width: 100, height: 50 });
    expect(scene.worldShiftOverride).toEqual([0, 0, 0]);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.captureStart);
    dots.positionData[0] = 99;
    dots.inViewData[1] = 1;
    capture.dispose();
    capture.dispose();
    expect(renderer.domElement).toEqual({ width: 800, height: 600 });
    expect(renderer.threeHost.setPane).toHaveBeenLastCalledWith(null);
    expect(scene.worldShiftOverride).toEqual([1, 2, 3]);
    expect([...dots.positionData]).toEqual([5, 6, 7]);
    expect([...dots.inViewData]).toEqual([1, 0]);
    expect(renderer.isCapturing).toBe(false);
    expect(emit.mock.calls.filter((c) => c[0] === EventBusEvent.captureEnd)).toHaveLength(1);
  });

  it('hides the line overlay for the capture and puts the lines back, with any drawn meanwhile', () => {
    const lines: object[] = [{ id: 1 }, { id: 2 }];
    const manager = { lines, clear: vi.fn(() => lines.splice(0)), add: vi.fn((l: object) => lines.push(l)) };

    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(manager as never);
    const capture = prepareMainViewCapture();

    capture.begin({ width: 100, height: 50 });
    expect(lines).toHaveLength(0);
    lines.push({ id: 3 });
    capture.dispose();
    expect(lines.map((l) => (l as { id: number }).id)).toEqual([1, 2, 3]);
  });

  it('rejects a bad size and a second begin', () => {
    const capture = prepareMainViewCapture();

    expect(() => capture.begin({ width: 0, height: 10 })).toThrow(RangeError);
    capture.begin({ width: 10, height: 10 });
    expect(() => capture.begin({ width: 10, height: 10 })).toThrow();
    capture.dispose();
  });

  it('dispose without begin restores the snapshot but emits no captureEnd', () => {
    const capture = prepareMainViewCapture();

    scene.worldShiftOverride = [0, 0, 0];
    capture.dispose();
    expect(scene.worldShiftOverride).toEqual([1, 2, 3]);
    expect(emit).not.toHaveBeenCalledWith(EventBusEvent.captureEnd);
  });
});
