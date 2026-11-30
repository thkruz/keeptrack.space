import { SoundManager } from '@app/engine/audio/sound-manager';
import { SoundNames } from '@app/engine/audio/sounds';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SoundManager chatter playback', () => {
  let sm: SoundManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => sm as any;

  beforeEach(() => {
    setupStandardEnvironment();
    sm = new SoundManager();
    vi.spyOn(sm, 'stop').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('skips the clip that played last and wraps past clip 8', () => {
    p().currentChatterClip_ = 8;
    vi.spyOn(Math, 'random').mockReturnValue(0.99); // clip 8
    const html = vi.spyOn(p(), 'playWithHtmlAudio').mockReturnValue(false);

    p().playChatter_();

    expect(html).toHaveBeenCalledWith('chatter1');
  });

  it('bumps to the next clip when the random clip matches the last one', () => {
    p().currentChatterClip_ = 3;
    vi.spyOn(Math, 'random').mockReturnValue(0.25); // clip 3
    const html = vi.spyOn(p(), 'playWithHtmlAudio').mockReturnValue(false);

    p().playChatter_();

    expect(html).toHaveBeenCalledWith('chatter4');
  });

  it('stops running chatter before playing and queues the next clip when the audio ends', () => {
    vi.useFakeTimers();
    p().currentChatterClip_ = 0;
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // clip 5
    const audio = { addEventListener: vi.fn() };

    p().htmlAudioElements.set('chatter5', audio);
    vi.spyOn(p(), 'playWithHtmlAudio').mockReturnValue(true);
    const playSpy = vi.spyOn(sm, 'play').mockImplementation(() => undefined);

    p().playChatter_();

    expect(sm.stop).toHaveBeenCalledWith(SoundNames.CHATTER, false);
    expect(audio.addEventListener).toHaveBeenCalledWith('ended', expect.any(Function), { once: true });
    audio.addEventListener.mock.calls[0][1]();
    vi.advanceTimersByTime(p().CHATTER_REPEAT_DELAY_MS);
    expect(playSpy).toHaveBeenCalledWith(SoundNames.CHATTER);
  });

  it('play(CHATTER) goes through playChatter_ when playback is allowed, and not when it is muted', () => {
    const chatter = vi.spyOn(p(), 'playChatter_').mockImplementation(() => undefined);

    p().isMute = true;
    sm.play(SoundNames.CHATTER);
    expect(chatter).not.toHaveBeenCalled();

    p().isMute = false;
    vi.spyOn(p(), 'canPlay_').mockReturnValue(true);
    sm.play(SoundNames.CHATTER);
    expect(chatter).toHaveBeenCalledTimes(1);
  });
});
