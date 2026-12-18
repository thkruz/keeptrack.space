/**
 * The scene owns its frame-time history: a graphics or display settings change restarts it, so the downgrade cascade
 * never acts on frames measured under the old settings (it used to need a plugin to reset it through /internal).
 */
import { Scene } from '@app/engine/core/scene';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { updateDisplaySettings, updateGraphicsSettings, updateSearchSettings } from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@test/environment/standard-env';

describe('Scene frame-time history', () => {
  let scene: Scene;

  beforeEach(() => {
    setupStandardEnvironment();
    scene = Scene.getInstance();
    // The step Scene.init runs to listen for settings changes.
    (scene as unknown as { wireSettingsListener_: () => void }).wireSettingsListener_();
    scene.drawTimeArray = new Array(150).fill(90);
  });

  const isFresh = (): boolean => scene.drawTimeArray.length === 150 && scene.drawTimeArray.every((v) => v === 16);

  it('restarts after a display change', () => {
    updateDisplaySettings({ isDrawSun: !settingsManager.isDrawSun });
    expect(isFresh()).toBe(true);
  });

  it('restarts after a graphics change', () => {
    updateGraphicsSettings({ isDisableGodrays: !settingsManager.isDisableGodrays });
    expect(isFresh()).toBe(true);
  });

  it('keeps the history for a patch that changes nothing or another settings group', () => {
    updateDisplaySettings({ isDrawSun: settingsManager.isDrawSun });
    updateSearchSettings({ searchLimit: settingsManager.searchLimit === 50 ? 60 : 50 });
    expect(isFresh()).toBe(false);
  });

  it('resetFrameTimeHistory starts over at 16 ms per frame', () => {
    scene.resetFrameTimeHistory();
    expect(isFresh()).toBe(true);
  });

  it('fires once per settings change and never per frame', () => {
    const reset = vi.spyOn(scene, 'resetFrameTimeHistory').mockClear();
    const track = (scene as unknown as { trackDrawTime_: (r: { dt: number }) => void }).trackDrawTime_.bind(scene);

    for (let i = 0; i < 300; i++) {
      track({ dt: 40 });
      EventBus.getInstance().emit(EventBusEvent.updateLoop);
    }
    expect(reset).not.toHaveBeenCalled();
    expect(scene.drawTimeArray.every((v) => v === 40)).toBe(true);

    updateGraphicsSettings({ isDisableGodrays: !settingsManager.isDisableGodrays });
    expect(reset).toHaveBeenCalledTimes(1);
    track({ dt: 40 });
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('keeps one settings listener when the scene is initialised again', () => {
    const wire = (scene as unknown as { wireSettingsListener_: () => void }).wireSettingsListener_.bind(scene);

    // The init step that wires the listener, run twice as a re-initialised scene would.
    wire();
    wire();
    const reset = vi.spyOn(scene, 'resetFrameTimeHistory').mockClear();

    // beforeEach wired it once and this test twice more: still one listener, so one reset per change.
    updateGraphicsSettings({ isDisableGodrays: !settingsManager.isDisableGodrays });
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
