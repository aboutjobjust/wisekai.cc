import type { Component } from 'solid-js';
import { Show, createEffect, createSignal } from 'solid-js';
import {
  PauseIcon,
  PlayIcon,
  StarIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from '@components/common/Icons';
import { audioEngine, type PlaybackState } from '@lib/audioEngine';
import { reportFavoriteToggle, syncExistingFavoritesOnce } from '@lib/telemetry';
import type { VoiceItem } from '@lib/types';

const FAV_STORAGE_KEY = 'wisekai:favorites:v1';
const VOL_STORAGE_KEY = 'wisekai:volume:v1';

interface VoiceDetailPlayerProps {
  voice: VoiceItem;
}

export const VoiceDetailPlayer: Component<VoiceDetailPlayerProps> = (props) => {
  const [playback, setPlayback] = createSignal<PlaybackState>(audioEngine.getState());
  const [isFav, setIsFav] = createSignal(false);
  const [volume, setVolume] = createSignal(1);
  const [muted, setMuted] = createSignal(false);

  const isThisPlaying = () => playback().playingSlugs.has(props.voice.slug);
  const progress = () => {
    const s = playback();
    if (s.activeVoice?.slug !== props.voice.slug || !s.duration) return 0;
    return Math.min(100, Math.max(0, (s.currentTime / s.duration) * 100));
  };

  createEffect(
    () => undefined,
    () => {
      try {
        const rawFav = localStorage.getItem(FAV_STORAGE_KEY);
        if (rawFav) {
          const arr = JSON.parse(rawFav);
          if (Array.isArray(arr)) {
            const validList = arr.filter((x): x is string => typeof x === 'string');
            if (validList.includes(props.voice.slug)) {
              setIsFav(true);
            }
            syncExistingFavoritesOnce(validList);
          }
        }
        const rawVol = localStorage.getItem(VOL_STORAGE_KEY);
        if (rawVol !== null) {
          const v = parseFloat(rawVol);
          if (Number.isFinite(v) && v >= 0 && v <= 1) {
            setVolume(v);
            audioEngine.setVolume(v);
          }
        }
      } catch {
        // Ignore storage errors
      }

      const unsub = audioEngine.subscribe((state) => setPlayback(state));

      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A' && tag !== 'INPUT') {
          e.preventDefault();
          handleTogglePlay();
        }
      };
      window.addEventListener('keydown', onKeyDown);

      return () => {
        unsub();
        window.removeEventListener('keydown', onKeyDown);
      };
    },
  );

  const handleTogglePlay = () => {
    if (isThisPlaying()) {
      audioEngine.stopAll(false);
    } else {
      audioEngine.setMode('single');
      audioEngine.play(props.voice);
    }
  };

  const handleToggleFavorite = () => {
    let action: 'add' | 'remove' = isFav() ? 'remove' : 'add';
    try {
      const rawFav = localStorage.getItem(FAV_STORAGE_KEY);
      const list: string[] = rawFav ? JSON.parse(rawFav) : [];
      const set = new Set(Array.isArray(list) ? list : []);
      if (set.has(props.voice.slug)) {
        set.delete(props.voice.slug);
        setIsFav(false);
        action = 'remove';
      } else {
        set.add(props.voice.slug);
        setIsFav(true);
        action = 'add';
      }
      localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify([...set]));
    } catch {
      const next = !isFav();
      setIsFav(next);
      action = next ? 'add' : 'remove';
    }
    reportFavoriteToggle(props.voice.slug, action);
  };

  const handleVolumeChange = (vol: number) => {
    setVolume(vol);
    if (vol > 0 && muted()) {
      setMuted(false);
      audioEngine.setMuted(false);
    }
    audioEngine.setVolume(vol);
    try {
      localStorage.setItem(VOL_STORAGE_KEY, String(vol));
    } catch {
      // Ignore storage errors
    }
  };

  const handleToggleMute = () => {
    const next = !muted();
    setMuted(next);
    audioEngine.setMuted(next);
  };

  return (
    <div class="overflow-hidden rounded-lg border border-line bg-surface">
      <div class="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div class="flex items-center gap-4">
          <button
            type="button"
            onPointerDown={() => audioEngine.prefetch(props.voice)}
            onClick={handleTogglePlay}
            aria-label={isThisPlaying() ? '停止する' : 'ボイスを再生する'}
            class="btn-primary h-12 w-12 shrink-0 !p-0"
          >
            <Show when={isThisPlaying()} fallback={<PlayIcon size={22} />}>
              <PauseIcon size={22} />
            </Show>
          </button>

          <div class="min-w-0">
            <h1 class="text-lg font-bold leading-snug text-ink sm:text-xl">
              {props.voice.text}
            </h1>
            <p class="mt-0.5 text-xs text-muted tabular-nums">
              <span>
                {props.voice.ruby}・{props.voice.duration.toFixed(1)}秒
              </span>
              <Show when={(props.voice.playsAll ?? 0) > 0}>
                <span>・{(props.voice.playsAll ?? 0).toLocaleString('ja-JP')}回再生</span>
              </Show>
              <Show when={(props.voice.favoriteCount ?? 0) > 0}>
                <span>
                  ・お気に入り {(props.voice.favoriteCount ?? 0).toLocaleString('ja-JP')}件
                </span>
              </Show>
            </p>
          </div>
        </div>

        <div class="flex items-center gap-3 self-end sm:self-center">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={muted() || volume() === 0 ? 'ミュート解除' : 'ミュート'}
              class="inline-flex h-8 w-8 items-center justify-center text-muted hover:text-ink"
            >
              <Show when={muted() || volume() === 0} fallback={<VolumeIcon size={17} />}>
                <VolumeMuteIcon size={17} />
              </Show>
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={muted() ? 0 : volume()}
              onInput={(e) => handleVolumeChange(parseFloat(e.currentTarget.value))}
              aria-label="音量"
              class="h-1 w-20 cursor-pointer accent-[var(--accent-bright)]"
            />
          </div>

          <button
            type="button"
            aria-pressed={isFav() ? 'true' : 'false'}
            onClick={handleToggleFavorite}
            class={isFav() ? 'btn-subtle btn-active !text-xs' : 'btn-subtle !text-xs'}
          >
            <StarIcon size={14} filled={isFav()} class="text-[var(--fav)]" />
            <span>{isFav() ? 'お気に入り済' : 'お気に入り'}</span>
          </button>
        </div>
      </div>

      <div class="h-0.5 w-full bg-subtle">
        <div
          class="h-full bg-[var(--accent-bright)] transition-[width] duration-75"
          style={{ width: `${progress()}%` }}
        />
      </div>
    </div>
  );
};
