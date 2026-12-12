import { settingsManager } from '@app/engine/core/engine-settings';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { SoundNames, sounds } from './sounds';

interface PlayingSound {
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  startTime: number;
}

export class SoundManager {
  readonly id = 'SoundManager';
  lastLongAudioTime = 0;
  private isMute_ = false;
  private readonly currentChatterClip_ = 0;
  voices: SpeechSynthesisVoice[] = [];
  nextChatter: ReturnType<typeof setTimeout>;
  private maxClickClip_ = 0;

  // Web Audio API properties
  private audioContext: AudioContext | null = null;
  private readonly audioBuffers: Map<string, AudioBuffer> = new Map();
  private readonly playingSounds: Map<string, PlayingSound[]> = new Map();
  private isAudioReady = false;
  private isInitScheduled_ = false;
  private audioLoadingPromise: Promise<void> | null = null;

  // Fallback to HTML5 Audio for speech and complex sounds
  private readonly htmlAudioElements: Map<string, HTMLAudioElement> = new Map();
  // Sounds that should always use HTML5 Audio due to length
  private readonly useHtmlAudioFor = new Set(['chatter1', 'chatter2', 'chatter3', 'chatter4', 'chatter5', 'chatter6', 'chatter7', 'chatter8']);

  private readonly LONG_AUDIO_COOLDOWN_MS = 30000;
  private readonly CHATTER_REPEAT_DELAY_MS = 10000;

  get isMute(): boolean {
    return this.isMute_;
  }

  set isMute(value: boolean) {
    if (this.isMute_ !== value) {
      this.isMute_ = value;
      if (value) {
        this.stopAll_();
      }
      EventBus.getInstance().emit(EventBusEvent.soundMuteChanged, value);
    }
  }

  toggleMute(): boolean {
    this.isMute = !this.isMute_;

    return this.isMute_;
  }

  constructor() {
    // Find the maxClickClip_
    Object.keys(sounds).forEach((key) => {
      if (key.startsWith('click')) {
        const clipNumber = Number.parseInt(key.replace('click', ''));

        if (clipNumber > this.maxClickClip_) {
          this.maxClickClip_ = clipNumber;
        }
      }
    });
  }

  init() {
    if (this.isAudioReady || this.isInitScheduled_) {
      return;
    }

    // Deployments that ship no audio/ assets (e.g. the companion embed) set this so
    // the SoundManager never opens an AudioContext or 404s ~40 clips at boot.
    if (settingsManager.isDisableSounds) {
      return;
    }

    this.isInitScheduled_ = true;

    // Voice initialization via EventBus
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      this.voices = this.speech_?.getVoices() ?? [];
    });

    // Nothing plays during boot, and creating the AudioContext plus starting ~40 clip fetches
    // competes with the catalog and shader work that decide how soon the app is usable
    // (about 280 ms of main-thread time at 4x CPU throttle). Start once the app is ready.
    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
      this.startAudio_();
    });
  }

  private startAudio_() {
    if (this.isAudioReady) {
      return;
    }

    try {
      // Initialize Web Audio Context
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();

      // Preload all audio
      this.audioLoadingPromise = this.preloadAllAudio().then(() => {
        this.isAudioReady = true;
      });
    } catch (error) {
      errorManagerInstance.log(`Web Audio API initialization failed, using HTML5 Audio fallback: ${error}`);
      this.audioContext = null;
      this.preloadHtmlAudio();
      this.isAudioReady = true;
    }
  }

  /**
   * speechSynthesis is OPTIONAL: Android WebViews (the Companion app) and some
   * kiosk browsers don't implement it, and referencing the bare global there is a
   * ReferenceError that kills engine init. Every use goes through this accessor.
   */
  private get speech_(): SpeechSynthesis | null {
    return 'speechSynthesis' in window ? window.speechSynthesis : null;
  }

  private async preloadAllAudio(): Promise<void> {
    if (!this.audioContext) {
      return;
    }

    const loadPromises = Object.entries(sounds).map(async ([key, path]) => {
      // HTML5 Audio sounds (chatter) are ~1.8 MB that most sessions never play,
      // so they are created lazily on first play instead of downloaded at boot.
      if (this.useHtmlAudioFor.has(key)) {
        return;
      }

      try {
        const response = await fetch(path);
        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await this.audioContext?.decodeAudioData(arrayBuffer);

        if (!audioBuffer) {
          throw new Error(`Failed to decode audio data: ${key}`);
        }

        this.audioBuffers.set(key, audioBuffer);
      } catch (error) {
        errorManagerInstance.warn(t7e('errorMsgs.audioLoadFailed').replace('{key}', key), error);
      }
    });

    await Promise.all(loadPromises);
  }

  private preloadHtmlAudio() {
    // Fallback to HTML5 Audio for all sounds (chatter stays lazy here too)
    Object.entries(sounds).forEach(([key, path]) => {
      if (this.useHtmlAudioFor.has(key)) {
        return;
      }

      const audio = new Audio(path);

      audio.preload = 'auto';
      audio.volume = this.getVolumeForSound(key);
      audio.load();
      this.htmlAudioElements.set(key, audio);
    });
  }

  /**
   * Chatter clips are never downloaded at boot; the element (and its network
   * fetch) is created on first play and cached for the rest of the session.
   */
  private getOrCreateHtmlAudio_(soundKey: string): HTMLAudioElement | null {
    const existing = this.htmlAudioElements.get(soundKey);

    if (existing) {
      return existing;
    }

    if (!this.useHtmlAudioFor.has(soundKey) || !sounds[soundKey]) {
      return null;
    }

    const audio = new Audio(sounds[soundKey]);

    audio.preload = 'auto';
    audio.volume = this.getVolumeForSound(soundKey);
    this.htmlAudioElements.set(soundKey, audio);

    return audio;
  }

  private getVolumeForSound(soundKey: string): number {
    if (soundKey.startsWith('click')) {
      return 0.15;
    } else if (soundKey.startsWith('chatter')) {
      return 0.25;
    } else if (soundKey === SoundNames.LOADING) {
      return 0.25;
    } else if (soundKey === SoundNames.EXPORT) {
      return 0.3;
    } else if (soundKey === 'error2') {
      return 0.5;
    } else if (soundKey.startsWith('beep') || soundKey.startsWith('genericBeep')) {
      return 0.3;
    } else if (soundKey === SoundNames.MENU_BUTTON) {
      return 0.25;
    }

    return 1.0;
  }

  private playWithWebAudio(soundKey: string, volume = 1.0): AudioBufferSourceNode | null {
    if (!this.audioContext || !this.audioBuffers.has(soundKey)) {
      return null;
    }

    const buffer = this.audioBuffers.get(soundKey)!;
    const source = this.audioContext.createBufferSource();
    const gainNode = this.audioContext.createGain();

    source.buffer = buffer;
    gainNode.gain.value = volume;

    source.connect(gainNode);
    gainNode.connect(this.audioContext.destination);

    // Track playing sound for potential stopping
    const playingSound: PlayingSound = {
      source,
      gainNode,
      startTime: this.audioContext.currentTime,
    };

    if (!this.playingSounds.has(soundKey)) {
      this.playingSounds.set(soundKey, []);
    }
    this.playingSounds.get(soundKey)!.push(playingSound);

    // Clean up when finished
    source.onended = () => {
      const sounds = this.playingSounds.get(soundKey);

      if (sounds) {
        const index = sounds.indexOf(playingSound);

        if (index > -1) {
          sounds.splice(index, 1);
        }
      }
    };

    source.start();

    return source;
  }

  private playWithHtmlAudio(soundKey: string): boolean {
    const audio = this.htmlAudioElements.get(soundKey) ?? this.getOrCreateHtmlAudio_(soundKey);

    if (!audio) {
      return false;
    }

    audio.currentTime = 0;
    audio.play()?.catch((error) => {
      errorManagerInstance.log(`Failed to play HTML audio: ${soundKey} ${error}`);
    });

    return true;
  }

  /**
   * Wait for all audio to be ready for playback
   */
  async waitForAudioReady(): Promise<void> {
    if (this.audioLoadingPromise) {
      await this.audioLoadingPromise;
    }
  }

  /**
   * Check if audio is ready for playback
   */
  get audioReady(): boolean {
    return this.isAudioReady;
  }

  /**
   * Create a new utterance for the specified text and add it to the queue.
   */
  speak(text: string) {
    const speech = this.speech_;

    if (this.isMute || !speech?.getVoices || typeof SpeechSynthesisUtterance === 'undefined') {
      return;
    }

    const msg = new SpeechSynthesisUtterance();

    msg.text = text;
    msg.volume = 0.5;
    msg.rate = 1;
    msg.pitch = 1;

    if (this.voices.length === 0) {
      this.voices = speech.getVoices();
    }

    msg.voice = this.voices.find((voice) => voice.name === 'Google UK English Female') ?? null;

    speech.speak(msg);
  }

  stop(soundName: SoundNames, isFadeout = true) {
    if (soundName === SoundNames.CHATTER) {
      clearTimeout(this.nextChatter);
      for (let i = 1; i <= 8; i++) {
        this.stop(`chatter${i}` as SoundNames, isFadeout);
      }

      return;
    }

    this.stopWebAudio_(soundName, isFadeout);
    this.stopHtmlAudio_(soundName, isFadeout);
  }

  private stopWebAudio_(soundName: SoundNames, isFadeout: boolean): void {
    // Stop Web Audio API sounds
    const playingSounds = this.playingSounds.get(soundName);

    if (playingSounds) {
      playingSounds.forEach(({ source, gainNode }) => {
        if (isFadeout && this.audioContext) {
          // Fade out over 1 second
          gainNode.gain.setTargetAtTime(0, this.audioContext.currentTime, 0.3);
          setTimeout(() => {
            try {
              source.stop();
            } catch {
              // Source may have already stopped
            }
          }, 1000);
        } else {
          try {
            source.stop();
          } catch {
            // Source may have already stopped
          }
        }
      });
      this.playingSounds.set(soundName, []);
    }
  }

  private stopHtmlAudio_(soundName: SoundNames, isFadeout: boolean): void {
    const htmlAudio = this.htmlAudioElements.get(soundName);

    if (htmlAudio) {
      if (isFadeout) {
        SoundManager.fadeOut_(htmlAudio);
      } else {
        htmlAudio.pause();
        htmlAudio.currentTime = 0;
      }
    }
  }

  private stopAll_(): void {
    // Stop all Web Audio API sounds
    this.playingSounds.forEach((sounds, key) => {
      sounds.forEach(({ source }) => {
        try {
          source.stop();
        } catch {
          // Source may have already stopped
        }
      });
      this.playingSounds.set(key, []);
    });

    // Stop all HTML5 Audio sounds
    this.htmlAudioElements.forEach((audio) => {
      audio.pause();
      audio.currentTime = 0;
    });

    // Stop chatter loop
    clearTimeout(this.nextChatter);

    // Cancel any speech synthesis (optional API — absent in Android WebViews)
    this.speech_?.cancel();
  }

  private static fadeOut_(sound: HTMLAudioElement, duration = 1000) {
    const volumeCached = sound.volume;
    const interval = 10;
    const steps = duration / interval;
    const decrement = sound.volume / steps;

    let i = 0;
    const intervalID = setInterval(() => {
      i++;
      if (sound.volume > 0.05) {
        sound.volume -= decrement;
      }

      if (i === steps) {
        sound.pause();
        sound.currentTime = 0;
        clearInterval(intervalID);
        sound.volume = volumeCached;
      }
    }, interval);
  }

  private canPlay_(): boolean {
    if (navigator.userActivation?.hasBeenActive === false) {
      return false;
    }

    if (this.isMute) {
      return false;
    }

    if (getEl('loading-screen', true)?.classList.contains('fullscreen')) {
      return false;
    }

    return true;
  }

  private playChatter_(): void {
    let random = Math.floor(Math.random() * 8) + 1;

    if (random === this.currentChatterClip_) {
      random++;
      if (random > 8) {
        random = 1;
      }
    }
    const soundKey = `chatter${random}`;

    this.stop(SoundNames.CHATTER, false);

    // Use HTML5 Audio for chatter (better for longer sounds)
    if (this.playWithHtmlAudio(soundKey)) {
      const audio = this.htmlAudioElements.get(soundKey)!;

      audio.addEventListener(
        'ended',
        () => {
          this.nextChatter = setTimeout(() => {
            this.play(SoundNames.CHATTER);
          }, this.CHATTER_REPEAT_DELAY_MS);
        },
        { once: true }
      );
    }
  }

  /** Pick the clip for a sound name; null when the sound is rate limited. */
  private resolveSoundKey_(soundName: SoundNames): string | null {
    switch (soundName) {
      case SoundNames.BEEP:
        return `genericBeep${Math.floor(Math.random() * 3) + 1}`;
      case SoundNames.WHOOSH:
        return `whoosh${Math.floor(Math.random() * 8) + 1}`;
      case SoundNames.ERROR:
        if (this.lastLongAudioTime + this.LONG_AUDIO_COOLDOWN_MS > Date.now()) {
          return null;
        }
        this.lastLongAudioTime = Date.now();

        return `error${Math.floor(Math.random() * 2) + 1}`;
      case SoundNames.CLICK:
        return `click${Math.floor(Math.random() * this.maxClickClip_) + 1}`;
      default:
        return soundName;
    }
  }

  play(soundName: SoundNames) {
    if (!this.canPlay_()) {
      return;
    }

    // Resume audio context if needed
    if (this.audioContext?.state === 'suspended') {
      this.audioContext.resume();
    }

    if (soundName === SoundNames.CHATTER) {
      this.playChatter_();

      return;
    }

    const soundKey = this.resolveSoundKey_(soundName);

    if (soundKey === null) {
      return;
    }
    const volume = this.getVolumeForSound(soundKey);

    // Try Web Audio API first, fallback to HTML5 Audio
    if (!this.playWithWebAudio(soundKey, volume)) {
      this.playWithHtmlAudio(soundKey);
    }
  }
}
