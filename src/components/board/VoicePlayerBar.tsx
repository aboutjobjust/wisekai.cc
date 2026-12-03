import type { Component } from 'solid-js';
import { Show, createEffect } from 'solid-js';
import {
  CloseIcon,
  ExternalLinkIcon,
  PauseIcon,
  PlayIcon,
  StopIcon,
  VolumeIcon,
  VolumeMuteIcon,
  XLogoIcon,
} from '@components/common/Icons';
import type { PlaybackState } from '@lib/audioEngine';
import { SITE_NAME, SITE_URL } from '@lib/constants';
import type { PlayMode, VoiceItem } from '@lib/types';

interface VoicePlayerBarProps {
  playback: PlaybackState;
  mode: PlayMode;
  volume: number;
  muted: boolean;
  onTogglePlay: () => void;
  onStopAll: () => void;
  onClose: () => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
}

function buildXShareUrl(voice: VoiceItem): string {
  const url = new URL('https://x.com/intent/tweet');
  url.searchParams.set('url', `${SITE_URL}/voices/${voice.slug}/`);
  url.searchParams.set('text', `「${voice.text}」 | ${SITE_NAME}`);
  url.searchParams.set('hashtags', 'ヰ世界情緒');
  return url.toString();
}

export const VoicePlayerBar: Component<VoicePlayerBarProps> = (props) => {
  createEffect(
    () => Boolean(props.playback.activeVoice),
    (isOpen) => {
      if (typeof document === 'undefined') return;
      if (isOpen) {
        document.documentElement.dataset.playerOpen = 'true';
      } else {
        delete document.documentElement.dataset.playerOpen;
      }
      return () => {
        delete document.documentElement.dataset.playerOpen;
      };
    },
  );

  const progress = () => {
    const d = props.playback.duration;
    if (!d || d <= 0) return 0;
    return Math.min(100, Math.max(0, (props.playback.currentTime / d) * 100));
  };

  return (
    <Show when={props.playback.activeVoice}>
      {(voice) => (
        <aside
          aria-label="再生コントローラー"
          class="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface"
        >
          <div class="pointer-events-none mx-auto max-w-5xl px-4 sm:px-6">
            <div class="relative">
              <button
                type="button"
                onClick={() => props.onClose()}
                aria-label="プレイヤーを閉じる"
                title="停止して閉じる"
                class="pointer-events-auto absolute bottom-0 right-0 z-10 inline-flex h-7 w-9 items-center justify-center rounded-t-md border border-b-0 border-line bg-surface text-muted transition-colors hover:bg-subtle hover:text-ink"
              >
                <CloseIcon size={15} />
              </button>
            </div>
          </div>

          <div class="h-0.5 w-full bg-subtle">
            <div
              class="h-full bg-[var(--accent-bright)] transition-[width] duration-75"
              style={{ width: `${progress()}%` }}
            />
          </div>

          <div class="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => props.onTogglePlay()}
                aria-label={props.playback.isPlaying ? '一時停止' : '再生'}
                class="btn-primary h-9 w-9 shrink-0 !p-0"
              >
                <Show when={props.playback.isPlaying} fallback={<PlayIcon size={16} />}>
                  <PauseIcon size={16} />
                </Show>
              </button>

              <Show when={props.mode === 'overlap' && props.playback.isPlaying}>
                <button
                  type="button"
                  onClick={() => props.onStopAll()}
                  aria-label="すべて停止"
                  title="すべて停止"
                  class="btn-subtle h-9 w-9 shrink-0 !p-0"
                >
                  <StopIcon size={15} />
                </button>
              </Show>

              <div class="min-w-0 flex-1">
                <a
                  href={`/voices/${voice().slug}/`}
                  class="inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-ink hover:text-accent"
                >
                  <span class="truncate">{voice().text}</span>
                  <ExternalLinkIcon size={13} class="shrink-0 text-muted" />
                </a>
                <p class="truncate text-xs text-muted">
                  {voice().streamShortTitle}
                  <Show when={props.playback.isLoading}>
                    <span class="ml-2 text-accent">読込中…</span>
                  </Show>
                </p>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <div class="hidden items-center gap-1.5 sm:flex">
                <button
                  type="button"
                  onClick={() => props.onToggleMute()}
                  aria-label={props.muted || props.volume === 0 ? 'ミュート解除' : 'ミュート'}
                  class="inline-flex h-8 w-8 items-center justify-center text-muted hover:text-ink"
                >
                  <Show when={props.muted || props.volume === 0} fallback={<VolumeIcon size={16} />}>
                    <VolumeMuteIcon size={16} />
                  </Show>
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={props.muted ? 0 : props.volume}
                  onInput={(e) => props.onVolumeChange(parseFloat(e.currentTarget.value))}
                  aria-label="音量"
                  class="h-1 w-20 cursor-pointer accent-[var(--accent-bright)]"
                />
              </div>

              <a
                href={buildXShareUrl(voice())}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="この台詞をXでポスト"
                title="Xでポスト"
                class="btn-subtle !h-8 !gap-1.5 !px-2.5 !py-0 !text-xs"
              >
                <XLogoIcon size={12} />
                <span>ポスト</span>
              </a>
            </div>
          </div>
        </aside>
      )}
    </Show>
  );
};
