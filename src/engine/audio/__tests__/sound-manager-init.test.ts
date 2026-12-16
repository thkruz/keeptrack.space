import { SoundManager } from '@app/engine/audio/sound-manager';
import { settingsManager } from '@app/engine/core/engine-settings';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SoundManager deferred start', () => {
  const audioContextCtor = vi.fn();

  beforeEach(() => {
    setupStandardEnvironment();
    audioContextCtor.mockReset();
    audioContextCtor.mockImplementation(function MockAudioContext() {
      return { state: 'running', decodeAudioData: vi.fn(), destination: {}, currentTime: 0 };
    });
    vi.stubGlobal('AudioContext', audioContextCtor);
    window.AudioContext = audioContextCtor as never;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline')))
    );
    settingsManager.isDisableSounds = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not open an AudioContext during init, only once the app is ready', () => {
    const manager = new SoundManager();

    manager.init();

    expect(audioContextCtor).not.toHaveBeenCalled();

    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

    expect(audioContextCtor).toHaveBeenCalledTimes(1);
  });

  it('never starts audio when sounds are disabled', () => {
    settingsManager.isDisableSounds = true;
    const manager = new SoundManager();

    manager.init();
    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

    expect(audioContextCtor).not.toHaveBeenCalled();
  });

  it('ignores a second init call', () => {
    const manager = new SoundManager();

    manager.init();
    manager.init();
    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

    expect(audioContextCtor).toHaveBeenCalledTimes(1);
  });

  it('falls back to HTML5 audio when the AudioContext constructor throws', () => {
    audioContextCtor.mockImplementation(() => {
      throw new Error('no audio');
    });
    const manager = new SoundManager();

    manager.init();
    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

    expect(manager.audioReady).toBe(true);
  });
});
