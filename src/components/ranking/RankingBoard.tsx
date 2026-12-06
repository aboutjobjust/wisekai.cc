import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createSignal, createUniqueId } from 'solid-js';
import { VoicePlayerBar } from '@components/board/VoicePlayerBar';
import { ExternalLinkIcon, PlayIcon, StarIcon } from '@components/common/Icons';
import { audioEngine, type PlaybackState } from '@lib/audioEngine';
import { reportFavoriteToggle, syncExistingFavoritesOnce } from '@lib/telemetry';
import type { VoiceItem } from '@lib/types';

const FAV_STORAGE_KEY = 'wisekai:favorites:v1';
const VOL_STORAGE_KEY = 'wisekai:volume:v1';

export type RankingTab = 'weekly' | 'monthly' | 'total' | 'favorites';

interface RankingTabMeta {
  id: RankingTab;
  label: string;
  description: string;
  unit: 'plays' | 'favorites';
}

const TABS: readonly RankingTabMeta[] = [
  { id: 'weekly', label: '週間再生数', description: '直近7日間の再生数ランキング', unit: 'plays' },
  { id: 'monthly', label: '月間再生数', description: '直近30日間の再生数ランキング', unit: 'plays' },
  { id: 'total', label: '累計再生数', description: '全期間の累計再生数ランキング', unit: 'plays' },
  {
    id: 'favorites',
    label: 'お気に入り数',
    description: 'お気に入り登録数ランキング',
    unit: 'favorites',
  },
];

const VALID_TABS = new Set<RankingTab>(['weekly', 'monthly', 'total', 'favorites']);

export interface RankingEntry {
  voice: VoiceItem;
  count: number;
}

interface RankingBoardProps {
  weekly: RankingEntry[];
  monthly: RankingEntry[];
  total: RankingEntry[];
  favorites: RankingEntry[];
  initialTab: RankingTab;
}

export const RankingBoard: Component<RankingBoardProps> = (props) => {
  const tabIdPrefix = createUniqueId();
  const [activeTab, setActiveTab] = createSignal<RankingTab>(props.initialTab);
  const [favorites, setFavorites] = createSignal<Set<string>>(new Set());
  const [volume, setVolume] = createSignal(1);
  const [muted, setMuted] = createSignal(false);
  const [playback, setPlayback] = createSignal<PlaybackState>(audioEngine.getState());

  const activeMeta = createMemo(() => TABS.find((t) => t.id === activeTab()) ?? TABS[0]);

  const activeEntries = createMemo<RankingEntry[]>(() => {
    switch (activeTab()) {
      case 'weekly':
        return props.weekly;
      case 'monthly':
        return props.monthly;
      case 'total':
        return props.total;
      case 'favorites':
        return props.favorites;
    }
  });

  createEffect(
    () => undefined,
    () => {
      try {
        const rawFav = localStorage.getItem(FAV_STORAGE_KEY);
        if (rawFav) {
          const parsed = JSON.parse(rawFav);
          if (Array.isArray(parsed)) {
            const validList = parsed.filter((x): x is string => typeof x === 'string');
            setFavorites(new Set(validList));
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
        // Ignore storage restrictions
      }

      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab') as RankingTab | null;
      if (tabParam && VALID_TABS.has(tabParam)) {
        setActiveTab(tabParam);
      }

      const unsub = audioEngine.subscribe((state) => {
        setPlayback(state);
      });

      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable);
        if (e.key === ' ' && !isEditable && playback().isPlaying) {
          e.preventDefault();
          audioEngine.stopAll(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);

      return () => {
        unsub();
        window.removeEventListener('keydown', onKeyDown);
      };
    },
  );

  const selectTab = (tab: RankingTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const nextUrl = tab === props.initialTab ? '/ranking/' : `/ranking/?tab=${tab}`;
      if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    }
  };

  const toggleFavorite = (slug: string, e: MouseEvent) => {
    e.stopPropagation();
    const next = new Set(favorites());
    let action: 'add' | 'remove';
    if (next.has(slug)) {
      next.delete(slug);
      action = 'remove';
    } else {
      next.add(slug);
      action = 'add';
    }
    setFavorites(next);
    try {
      localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // Ignore storage errors
    }
    reportFavoriteToggle(slug, action);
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
    <section aria-label="人気ボイスランキング">
      <div
        role="tablist"
        aria-label="ランキング種別"
        class="flex flex-wrap items-center gap-1.5 border-b border-line pb-4"
      >
        <For each={TABS}>
          {(tab) => {
            const isSelected = () => activeTab() === tab.id;
            return (
              <button
                id={`${tabIdPrefix}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected() ? 'true' : 'false'}
                aria-controls={`${tabIdPrefix}-panel`}
                onClick={() => selectTab(tab.id)}
                class={isSelected() ? 'tag-chip tag-chip-on !px-3 !py-1.5' : 'tag-chip !px-3 !py-1.5'}
              >
                {tab.label}
              </button>
            );
          }}
        </For>
      </div>

      <div
        id={`${tabIdPrefix}-panel`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-tab-${activeTab()}`}
        class="mt-4"
      >
        <p class="text-xs text-muted">{activeMeta().description}</p>

        <Show
          when={activeEntries().length > 0}
          fallback={
            <div class="mt-3 rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
              <p class="text-sm text-ink">この期間の集計データはまだありません。</p>
              <p class="mt-1.5 text-xs text-muted">
                ボイスを再生・お気に入り登録すると、次回の定期集計でランキングに反映されます。
              </p>
              <a href="/" class="btn-primary mt-4">
                ボイス一覧へ戻る
              </a>
            </div>
          }
        >
          <ol class="mt-3 space-y-2">
            <For each={activeEntries()}>
              {(entry, index) => {
                const rank = () => index() + 1;
                const isPlaying = () => playback().playingSlugs.has(entry.voice.slug);
                const isFav = () => favorites().has(entry.voice.slug);
                const isTopThree = () => rank() <= 3;

                return (
                  <li
                    class={
                      isPlaying()
                        ? 'flex items-stretch overflow-hidden rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] transition-colors'
                        : 'flex items-stretch overflow-hidden rounded-lg border border-line bg-surface transition-colors hover:border-[var(--line-strong)]'
                    }
                  >
                    <div
                      class={
                        isTopThree()
                          ? 'flex w-11 shrink-0 items-center justify-center border-r border-line bg-[var(--accent-soft)] text-sm font-bold tabular-nums text-[var(--accent-soft-ink)] sm:w-12'
                          : 'flex w-11 shrink-0 items-center justify-center border-r border-line bg-subtle text-xs font-semibold tabular-nums text-muted sm:w-12'
                      }
                      aria-label={`${rank()}位`}
                    >
                      {rank()}
                    </div>

                    <button
                      type="button"
                      onPointerDown={() => audioEngine.prefetch(entry.voice)}
                      onClick={() => {
                        audioEngine.setMode('single');
                        audioEngine.play(entry.voice);
                      }}
                      class="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left sm:px-4"
                    >
                      <span
                        class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-subtle text-accent"
                        aria-hidden="true"
                      >
                        <Show when={isPlaying()} fallback={<PlayIcon size={13} />}>
                          <span class="inline-flex h-3 items-end gap-0.5">
                            <span class="animate-voice-bar-1 h-full w-0.5 bg-current" />
                            <span class="animate-voice-bar-2 h-full w-0.5 bg-current" />
                            <span class="animate-voice-bar-3 h-full w-0.5 bg-current" />
                          </span>
                        </Show>
                      </span>

                      <span class="min-w-0 flex-1">
                        <span class="block break-words text-sm font-medium text-ink">
                          {entry.voice.text}
                        </span>
                        <span class="mt-0.5 block text-xs text-muted">
                          {entry.voice.streamShortTitle}・{entry.voice.duration.toFixed(1)}秒
                        </span>
                      </span>

                      <span class="shrink-0 text-right tabular-nums">
                        <Show
                          when={activeMeta().unit === 'favorites'}
                          fallback={
                            <span class="text-sm font-semibold text-ink">
                              {entry.count.toLocaleString('ja-JP')}
                              <span class="ml-0.5 text-[11px] font-normal text-muted">回</span>
                            </span>
                          }
                        >
                          <span class="inline-flex items-center gap-1 text-sm font-semibold text-ink">
                            <StarIcon size={13} filled={true} class="text-[var(--fav)]" />
                            <span>{entry.count.toLocaleString('ja-JP')}</span>
                          </span>
                        </Show>
                      </span>
                    </button>

                    <div class="flex shrink-0 items-center border-l border-line">
                      <button
                        type="button"
                        aria-label={
                          isFav()
                            ? `「${entry.voice.text}」をお気に入りから解除`
                            : `「${entry.voice.text}」をお気に入りに追加`
                        }
                        aria-pressed={isFav() ? 'true' : 'false'}
                        onClick={(e) => toggleFavorite(entry.voice.slug, e)}
                        class={
                          isFav()
                            ? 'inline-flex h-full items-center px-2.5 text-[var(--fav)] transition-colors hover:bg-subtle'
                            : 'inline-flex h-full items-center px-2.5 text-muted transition-colors hover:bg-subtle hover:text-[var(--fav)]'
                        }
                      >
                        <StarIcon size={15} filled={isFav()} />
                      </button>
                      <a
                        href={`/voices/${entry.voice.slug}/`}
                        aria-label={`「${entry.voice.text}」の詳細ページ`}
                        title="詳細を見る"
                        class="inline-flex h-full items-center border-l border-line px-2.5 text-muted transition-colors hover:bg-subtle hover:text-accent"
                      >
                        <ExternalLinkIcon size={14} />
                      </a>
                    </div>
                  </li>
                );
              }}
            </For>
          </ol>
        </Show>
      </div>

      <VoicePlayerBar
        playback={playback()}
        mode="single"
        volume={volume()}
        muted={muted()}
        onTogglePlay={() => audioEngine.togglePlayPause()}
        onStopAll={() => audioEngine.stopAll(false)}
        onClose={() => audioEngine.stopAll(true)}
        onVolumeChange={handleVolumeChange}
        onToggleMute={handleToggleMute}
      />
    </section>
  );
};
