import { reportVoicePlay } from './telemetry';
import type { PlayMode, VoiceItem } from './types';

export interface PlaybackState {
  activeVoice: VoiceItem | null;
  playingSlugs: ReadonlySet<string>;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
}

type StateListener = (state: PlaybackState) => void;

const MAX_CONCURRENT_OVERLAP = 20;

/**
 * Lightweight, zero-dependency, CORS-safe, strictly on-demand audio engine.
 * - Makes ZERO network requests on page load.
 * - Prefetches on pointerdown/hover for near-0ms click latency.
 * - Supports single, overlap (rapid-fire layering), and sequential modes.
 */
class AudioEngine {
  private pool = new Map<string, HTMLAudioElement>();
  private overlapInstances = new Set<HTMLAudioElement>();
  private playingSlugs = new Set<string>();
  private activeAudio: HTMLAudioElement | null = null;
  private activeVoice: VoiceItem | null = null;
  private isLoading = false;
  private currentTime = 0;
  private duration = 0;
  private volume = 1;
  private muted = false;
  private mode: PlayMode = 'single';
  private listeners = new Set<StateListener>();
  private onEndedCallback: ((voice: VoiceItem) => void) | null = null;

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  setOnEnded(cb: ((voice: VoiceItem) => void) | null): void {
    this.onEndedCallback = cb;
  }

  getState(): PlaybackState {
    return {
      activeVoice: this.activeVoice,
      playingSlugs: new Set(this.playingSlugs),
      isPlaying: this.playingSlugs.size > 0,
      isLoading: this.isLoading,
      currentTime: this.currentTime,
      duration: this.duration,
    };
  }

  setMode(mode: PlayMode): void {
    this.mode = mode;
  }

  setVolume(vol: number): void {
    this.volume = Math.min(1, Math.max(0, vol));
    this.applyVolumeToAll();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolumeToAll();
  }

  private effectiveVolume(): number {
    return this.muted ? 0 : this.volume;
  }

  private applyVolumeToAll(): void {
    const v = this.effectiveVolume();
    for (const audio of this.pool.values()) {
      audio.volume = v;
    }
    for (const audio of this.overlapInstances) {
      audio.volume = v;
    }
  }

  /** Warm up an audio file just before click (e.g. on pointerdown) without playing */
  prefetch(voice: VoiceItem): void {
    if (typeof window === 'undefined') return;
    if (this.pool.has(voice.slug)) return;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = voice.audioUrl;
    audio.volume = this.effectiveVolume();
    this.pool.set(voice.slug, audio);
  }

  play(voice: VoiceItem): void {
    if (typeof window === 'undefined') return;

    if (this.mode === 'overlap') {
      this.playOverlap(voice);
      return;
    }

    // Stop previous single/sequential playback
    this.stopAllInternal(false);

    let audio = this.pool.get(voice.slug);
    if (!audio) {
      audio = new Audio();
      audio.preload = 'auto';
      audio.src = voice.audioUrl;
      this.pool.set(voice.slug, audio);
    }

    audio.volume = this.effectiveVolume();
    audio.currentTime = 0;

    this.activeAudio = audio;
    this.activeVoice = voice;
    this.duration = Number.isFinite(audio.duration) ? audio.duration : voice.duration;
    this.currentTime = 0;
    this.isLoading = audio.readyState < 3;
    this.playingSlugs.add(voice.slug);
    this.emit();

    const onLoadedMeta = () => {
      if (this.activeAudio === audio && Number.isFinite(audio.duration)) {
        this.duration = audio.duration;
        this.emit();
      }
    };
    const onPlaying = () => {
      if (this.activeAudio === audio) {
        this.isLoading = false;
        this.playingSlugs.add(voice.slug);
        this.emit();
      }
    };
    const onTimeUpdate = () => {
      if (this.activeAudio === audio) {
        this.currentTime = audio.currentTime;
        if (Number.isFinite(audio.duration)) this.duration = audio.duration;
        this.emit();
      }
    };
    const onEnded = () => {
      cleanup();
      if (this.activeAudio === audio) {
        this.playingSlugs.delete(voice.slug);
        this.currentTime = 0;
        this.isLoading = false;
        this.emit();
        if (this.mode === 'sequential' && this.onEndedCallback) {
          this.onEndedCallback(voice);
        }
      }
    };
    const onPause = () => {
      if (this.activeAudio === audio && !audio.ended) {
        this.playingSlugs.delete(voice.slug);
        this.isLoading = false;
        this.emit();
      }
    };
    const onError = () => {
      cleanup();
      this.playingSlugs.delete(voice.slug);
      this.isLoading = false;
      this.emit();
    };

    const cleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoadedMeta);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
    };

    // Clear previous handlers by replacing via abort-like helper
    audio.addEventListener('loadedmetadata', onLoadedMeta);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('error', onError);

    // Store cleanup hook on element
    (audio as HTMLAudioElement & { _cleanup?: () => void })._cleanup?.();
    (audio as HTMLAudioElement & { _cleanup?: () => void })._cleanup = cleanup;

    audio
      .play()
      .then(() => {
        reportVoicePlay(voice.slug);
      })
      .catch(() => {
        this.playingSlugs.delete(voice.slug);
        this.isLoading = false;
        this.emit();
      });
  }

  private playOverlap(voice: VoiceItem): void {
    // Limit simultaneous instances to protect memory
    if (this.overlapInstances.size >= MAX_CONCURRENT_OVERLAP) {
      const oldest = this.overlapInstances.values().next().value;
      if (oldest) {
        oldest.pause();
        this.overlapInstances.delete(oldest);
      }
    }

    const audio = new Audio(voice.audioUrl);
    audio.volume = this.effectiveVolume();
    this.overlapInstances.add(audio);

    this.activeVoice = voice;
    this.activeAudio = audio;
    this.duration = voice.duration;
    this.currentTime = 0;
    this.isLoading = false;
    this.playingSlugs.add(voice.slug);
    this.emit();

    const finish = () => {
      this.overlapInstances.delete(audio);
      // Only remove slug if no other overlap instance is still playing this slug
      let stillPlaying = false;
      for (const inst of this.overlapInstances) {
        if (inst.src === audio.src && !inst.paused && !inst.ended) {
          stillPlaying = true;
          break;
        }
      }
      if (!stillPlaying) {
        this.playingSlugs.delete(voice.slug);
      }
      this.emit();
    };

    audio.addEventListener('ended', finish, { once: true });
    audio.addEventListener('error', finish, { once: true });
    audio
      .play()
      .then(() => {
        reportVoicePlay(voice.slug);
      })
      .catch(finish);
  }

  togglePlayPause(): void {
    if (!this.activeVoice) return;
    if (this.playingSlugs.size > 0 && this.activeAudio && !this.activeAudio.paused) {
      this.activeAudio.pause();
      this.playingSlugs.delete(this.activeVoice.slug);
      this.emit();
    } else if (this.activeAudio && this.activeAudio.currentTime > 0 && !this.activeAudio.ended) {
      this.playingSlugs.add(this.activeVoice.slug);
      this.emit();
      this.activeAudio.play().catch(() => {
        if (this.activeVoice) this.playingSlugs.delete(this.activeVoice.slug);
        this.emit();
      });
    } else {
      this.play(this.activeVoice);
    }
  }

  stopAll(clearActive = false): void {
    this.stopAllInternal(clearActive);
    this.emit();
  }

  private stopAllInternal(clearActive: boolean): void {
    if (this.activeAudio) {
      const el = this.activeAudio as HTMLAudioElement & { _cleanup?: () => void };
      el._cleanup?.();
      el._cleanup = undefined;
      this.activeAudio.pause();
      this.activeAudio.currentTime = 0;
    }
    for (const inst of this.overlapInstances) {
      inst.pause();
      inst.currentTime = 0;
    }
    this.overlapInstances.clear();
    this.playingSlugs.clear();
    this.currentTime = 0;
    this.isLoading = false;
    if (clearActive) {
      this.activeAudio = null;
      this.activeVoice = null;
      this.duration = 0;
    }
  }

  private emit(): void {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}

export const audioEngine = new AudioEngine();
