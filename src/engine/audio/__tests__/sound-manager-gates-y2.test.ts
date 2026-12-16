/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private SoundManager members. */
import { SoundManager } from '@app/engine/audio/sound-manager';
import { sounds } from '@app/engine/audio/sounds';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SoundManager gates y2', () => {
  let sm: SoundManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = () => sm as any;

  beforeEach(() => {
    setupStandardEnvironment();
    sm = new SoundManager();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('preloadAllAudio', () => {
    it('does nothing without an audio context', async () => {
      const fetchMock = vi.fn();

      vi.stubGlobal('fetch', fetchMock);
      s().audioContext = null;

      await s().preloadAllAudio();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('decodes every sound except the lazily loaded chatter clips', async () => {
      const fetchMock = vi.fn(() => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) }));
      const decoded = { duration: 1 };

      vi.stubGlobal('fetch', fetchMock);
      s().audioContext = { decodeAudioData: vi.fn(() => Promise.resolve(decoded)) };

      await s().preloadAllAudio();

      const expectedKeys = Object.keys(sounds).filter((k) => !s().useHtmlAudioFor.has(k));

      expect(fetchMock).toHaveBeenCalledTimes(expectedKeys.length);
      expect(s().audioBuffers.size).toBe(expectedKeys.length);
      expect(s().audioBuffers.has('chatter1')).toBe(false);
      expect(s().audioBuffers.get(expectedKeys[0])).toBe(decoded);
    });

    it('warns and skips a sound that fails to decode', async () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) }))
      );
      s().audioContext = { decodeAudioData: vi.fn(() => Promise.resolve(null)) };

      await s().preloadAllAudio();

      expect(s().audioBuffers.size).toBe(0);
      expect(warn).toHaveBeenCalled();
    });

    it('warns and continues when a fetch rejects', async () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(new Error('offline')))
      );
      s().audioContext = { decodeAudioData: vi.fn() };

      await s().preloadAllAudio();

      expect(s().audioBuffers.size).toBe(0);
      expect(warn).toHaveBeenCalled();
    });
  });

  describe('playWithWebAudio', () => {
    const makeContext = () => {
      const source = { buffer: null as unknown, connect: vi.fn(), start: vi.fn(), onended: null as null | (() => void) };
      const gainNode = { gain: { value: 0 }, connect: vi.fn() };

      return {
        source,
        gainNode,
        context: { currentTime: 12, destination: {}, createBufferSource: () => source, createGain: () => gainNode },
      };
    };

    it('returns null without a context or without the buffer', () => {
      expect(s().playWithWebAudio('click2')).toBeNull();

      s().audioContext = makeContext().context;

      expect(s().playWithWebAudio('click2')).toBeNull();
    });

    it('wires the graph, tracks the sound and removes it when it ends', () => {
      const { source, gainNode, context } = makeContext();
      const buffer = { duration: 1 };

      s().audioContext = context;
      s().audioBuffers.set('click2', buffer);

      const result = s().playWithWebAudio('click2', 0.4);

      expect(result).toBe(source);
      expect(source.buffer).toBe(buffer);
      expect(gainNode.gain.value).toBe(0.4);
      expect(source.connect).toHaveBeenCalledWith(gainNode);
      expect(gainNode.connect).toHaveBeenCalledWith(context.destination);
      expect(source.start).toHaveBeenCalledTimes(1);
      expect(s().playingSounds.get('click2')).toHaveLength(1);
      expect(s().playingSounds.get('click2')[0].startTime).toBe(12);

      source.onended?.();

      expect(s().playingSounds.get('click2')).toHaveLength(0);
    });

    it('appends to the existing list for a repeated sound and tolerates a vanished list on end', () => {
      const first = makeContext();

      s().audioContext = first.context;
      s().audioBuffers.set('click2', {});
      s().playWithWebAudio('click2');
      s().playWithWebAudio('click2');

      expect(s().playingSounds.get('click2')).toHaveLength(2);

      s().playingSounds.delete('click2');
      first.source.onended?.();

      expect(s().playingSounds.has('click2')).toBe(false);
    });
  });

  describe('speak', () => {
    const makeSpeech = (voices: { name: string }[]) => ({ getVoices: vi.fn(() => voices), speak: vi.fn() });
    let utterances: Record<string, unknown>[];

    beforeEach(() => {
      utterances = [];
      vi.stubGlobal(
        'SpeechSynthesisUtterance',
        class {
          constructor() {
            utterances.push(this as unknown as Record<string, unknown>);
          }
        }
      );
    });

    it('stays silent when muted', () => {
      const speech = makeSpeech([]);

      vi.spyOn(sm as never, 'speech_', 'get').mockReturnValue(speech as never);
      s().isMute_ = true;

      sm.speak('hello');

      expect(speech.speak).not.toHaveBeenCalled();
    });

    it('stays silent without speech synthesis or without getVoices', () => {
      const getter = vi.spyOn(sm as never, 'speech_', 'get');
      const noVoices = { speak: vi.fn() };

      getter.mockReturnValue(null as never);
      sm.speak('hello');
      getter.mockReturnValue(noVoices as never);
      sm.speak('hello');

      expect(utterances).toHaveLength(0);
      expect(noVoices.speak).not.toHaveBeenCalled();
    });

    it('stays silent when SpeechSynthesisUtterance does not exist', () => {
      const speech = makeSpeech([]);

      vi.spyOn(sm as never, 'speech_', 'get').mockReturnValue(speech as never);
      vi.stubGlobal('SpeechSynthesisUtterance', undefined);

      sm.speak('hello');

      expect(speech.speak).not.toHaveBeenCalled();
    });

    it('speaks with the preferred voice, loading voices when none are cached', () => {
      const uk = { name: 'Google UK English Female' };
      const speech = makeSpeech([{ name: 'Other' }, uk]);

      vi.spyOn(sm as never, 'speech_', 'get').mockReturnValue(speech as never);
      sm.voices = [];

      sm.speak('hello world');

      expect(sm.voices).toHaveLength(2);
      expect(utterances[0]).toMatchObject({ text: 'hello world', volume: 0.5, rate: 1, pitch: 1, voice: uk });
      expect(speech.speak).toHaveBeenCalledWith(utterances[0]);
    });

    it('uses no voice when the preferred one is missing and keeps cached voices', () => {
      const speech = makeSpeech([{ name: 'Other' }]);

      vi.spyOn(sm as never, 'speech_', 'get').mockReturnValue(speech as never);
      sm.voices = [{ name: 'Cached' } as SpeechSynthesisVoice];

      sm.speak('hi');

      expect(speech.getVoices).not.toHaveBeenCalled();
      expect(utterances[0].voice).toBeNull();
    });
  });
});
