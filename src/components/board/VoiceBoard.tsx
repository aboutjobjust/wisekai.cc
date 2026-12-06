import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createSignal, createUniqueId } from 'solid-js';
import {
  CloseIcon,
  LayersIcon,
  RepeatIcon,
  SearchIcon,
  ShuffleIcon,
  StarIcon,
  StopIcon,
} from '@components/common/Icons';
import { VoicePlayerBar } from './VoicePlayerBar';
import { audioEngine, type PlaybackState } from '@lib/audioEngine';
import { unpackVoices } from '@lib/compact';
import { SITE_NAME } from '@lib/constants';
import { buildSearchIndex, filterAndSortVoices } from '@lib/search';
import { reportFavoriteToggle, syncExistingFavoritesOnce } from '@lib/telemetry';
import type { CompactVoice, PlayMode, SortKey, StreamSummary, TagItem } from '@lib/types';

const VALID_SORT_KEYS: readonly SortKey[] = [
  'ruby',
  'popular',
  'trending',
  'favorites',
  'stream',
  'newest',
  'duration',
];

const FAV_STORAGE_KEY = 'wisekai:favorites:v1';
const VOL_STORAGE_KEY = 'wisekai:volume:v1';

interface VoiceBoardProps {
  voices: CompactVoice[];
  tags: TagItem[];
  streams: StreamSummary[];
  initialTag?: string;
  initialStream?: string;
  syncUrl?: boolean;
  hideTagFilter?: boolean;
}

export const VoiceBoard: Component<VoiceBoardProps> = (props) => {
  const searchId = createUniqueId();
  const sortSelectId = createUniqueId();

  let searchInputRef: HTMLInputElement | undefined;

  const [query, setQuery] = createSignal('');
  const [selectedTags, setSelectedTags] = createSignal<string[]>(
    props.initialTag ? [props.initialTag] : [],
  );
  const [selectedStream, setSelectedStream] = createSignal(props.initialStream ?? '');
  const [onlyFavorites, setOnlyFavorites] = createSignal(false);
  const [sortKey, setSortKey] = createSignal<SortKey>(props.initialStream ? 'stream' : 'ruby');
  const [playMode, setPlayMode] = createSignal<PlayMode>('single');
  const [favorites, setFavorites] = createSignal<Set<string>>(new Set());
  const [volume, setVolume] = createSignal(1);
  const [muted, setMuted] = createSignal(false);
  const [playback, setPlayback] = createSignal<PlaybackState>(audioEngine.getState());
  const [hydrated, setHydrated] = createSignal(false);

  const unpackedVoices = createMemo(() => unpackVoices(props.voices, props.streams, props.tags));
  let cachedSearchIndex: ReturnType<typeof buildSearchIndex> | undefined;
  const getSearchIndex = () => {
    if (!cachedSearchIndex) {
      cachedSearchIndex = buildSearchIndex(unpackedVoices());
    }
    return cachedSearchIndex;
  };

  const defaultSort: SortKey = props.initialStream ? 'stream' : 'ruby';

  const filteredVoices = createMemo(() => {
    const q = query();
    const tags = selectedTags();
    const stream = selectedStream();
    const fav = onlyFavorites();
    const sort = sortKey();

    if (
      !q.trim() &&
      !fav &&
      sort === defaultSort &&
      (!stream || stream === props.initialStream) &&
      tags.length === 0
    ) {
      return unpackedVoices();
    }

    return filterAndSortVoices(getSearchIndex(), {
      query: q,
      tags,
      streamId: stream,
      onlyFavorites: fav,
      favorites: favorites(),
      sort,
    });
  });

  const showStatBadge = createMemo(
    () => sortKey() === 'popular' || sortKey() === 'trending' || sortKey() === 'favorites',
  );

  const formatSortBadge = (voice: { playsAll?: number; plays7d?: number; favoriteCount?: number }) => {
    const key = sortKey();
    if (key === 'popular' && (voice.playsAll ?? 0) > 0) {
      return `${(voice.playsAll ?? 0).toLocaleString('ja-JP')}回`;
    }
    if (key === 'trending' && (voice.plays7d ?? 0) > 0) {
      return `${(voice.plays7d ?? 0).toLocaleString('ja-JP')}回`;
    }
    if (key === 'favorites' && (voice.favoriteCount ?? 0) > 0) {
      return `★${(voice.favoriteCount ?? 0).toLocaleString('ja-JP')}`;
    }
    return '';
  };

  const hasActiveFilter = createMemo(
    () =>
      query().trim().length > 0 ||
      (!props.hideTagFilter && selectedTags().length > 0) ||
      (!props.initialStream && selectedStream().length > 0) ||
      onlyFavorites(),
  );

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

      if (props.syncUrl) {
        const params = new URLSearchParams(window.location.search);
        const q = params.get('q');
        const tagsParam = params.get('tags') ?? params.get('tag');
        const stream = params.get('stream');
        const fav = params.get('fav');
        const sort = params.get('sort') as SortKey | null;

        if (q) setQuery(q);
        if (tagsParam) {
          const validTagIds = new Set(props.tags.map((t) => t.id));
          const list = tagsParam
            .split(',')
            .map((s) => s.trim().replace(/^\/+|\/+$/g, ''))
            .filter((s) => validTagIds.has(s));
          if (list.length > 0) setSelectedTags(list);
        }
        if (stream && props.streams.some((s) => s.id === stream)) {
          setSelectedStream(stream);
        }
        if (fav === '1') setOnlyFavorites(true);
        if (sort && VALID_SORT_KEYS.includes(sort)) {
          setSortKey(sort);
        }
      }

      setHydrated(true);

      const unsub = audioEngine.subscribe((state) => {
        setPlayback(state);
      });

      audioEngine.setOnEnded((finishedVoice) => {
        const list = filteredVoices();
        if (list.length === 0) return;
        const idx = list.findIndex((v) => v.slug === finishedVoice.slug);
        if (idx >= 0 && idx + 1 < list.length) {
          audioEngine.play(list[idx + 1]);
        }
      });

      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable);

        if (e.key === '/' && !isEditable) {
          e.preventDefault();
          searchInputRef?.focus();
        } else if (e.key === 'Escape' && document.activeElement === searchInputRef) {
          setQuery('');
          searchInputRef?.blur();
        } else if (e.key === ' ' && !isEditable && playback().isPlaying) {
          e.preventDefault();
          audioEngine.stopAll(false);
        }
      };

      window.addEventListener('keydown', onKeyDown);

      return () => {
        unsub();
        audioEngine.setOnEnded(null);
        window.removeEventListener('keydown', onKeyDown);
      };
    },
  );

  createEffect(
    () => playMode(),
    (mode) => {
      audioEngine.setMode(mode);
    },
  );

  createEffect(
    () =>
      [hydrated(), query(), selectedTags(), selectedStream(), onlyFavorites(), sortKey()] as const,
    ([isReady, q, tags, stream, fav, sort]) => {
      if (!isReady || !props.syncUrl) return;
      const trimmedQ = q.trim();
      const hasExtraFilter = Boolean(trimmedQ || stream || fav || sort !== 'ruby');

      let nextUrl: string;
      let nextTitle = SITE_NAME;

      if (!hasExtraFilter && tags.length === 1) {
        nextUrl = `/tags/${tags[0]}/`;
        const tagObj = props.tags.find((t) => t.id === tags[0]);
        if (tagObj) nextTitle = `#${tagObj.title} | ${SITE_NAME}`;
      } else if (!hasExtraFilter && tags.length === 0) {
        nextUrl = '/';
      } else {
        const params = new URLSearchParams();
        if (trimmedQ) params.set('q', trimmedQ);
        if (tags.length > 0) params.set('tags', tags.join(','));
        if (stream) params.set('stream', stream);
        if (fav) params.set('fav', '1');
        if (sort !== 'ruby') params.set('sort', sort);
        const qs = params.toString();
        nextUrl = qs ? `/?${qs}` : '/';
      }

      if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
      if (document.title !== nextTitle) {
        document.title = nextTitle;
      }
    },
  );

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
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

  const handlePlayRandom = () => {
    const list = filteredVoices();
    if (list.length === 0) return;
    const activeSlug = playback().activeVoice?.slug;
    const pool = list.length > 1 ? list.filter((v) => v.slug !== activeSlug) : list;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    audioEngine.play(picked);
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

  const resetFilters = () => {
    setQuery('');
    if (!props.hideTagFilter) setSelectedTags([]);
    if (!props.initialStream) setSelectedStream('');
    setOnlyFavorites(false);
  };

  const cyclePlayMode = () => {
    const order: PlayMode[] = ['single', 'overlap', 'sequential'];
    const idx = order.indexOf(playMode());
    setPlayMode(order[(idx + 1) % order.length]);
  };

  const playModeMeta = createMemo(() => {
    switch (playMode()) {
      case 'overlap':
        return { label: '重ね', title: '連打して重ね再生（クリックで切替）' };
      case 'sequential':
        return { label: '連続', title: '次のボタンを自動再生（クリックで切替）' };
      case 'single':
      default:
        return { label: '単発', title: '1つずつ再生（クリックで切替）' };
    }
  });

  return (
    <section aria-label="ボイス検索・一覧">
      {/* Controls (Filter & Sort) */}
      <div class="space-y-3 border-b border-line pb-5 sm:pb-6">
        <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div class="relative flex-1">
            <label for={searchId} class="sr-only">
              台詞・読み・タグで検索
            </label>
            <SearchIcon
              size={16}
              class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              ref={searchInputRef}
              id={searchId}
              type="search"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder="台詞・読み・タグで検索"
              autocomplete="off"
              class="h-9 w-full rounded-md border border-line bg-surface pl-9 pr-8 text-sm text-ink placeholder:text-muted focus:border-[var(--accent)] [&::-webkit-search-cancel-button]:hidden"
            />
            <Show when={query().length > 0}>
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="検索語をクリア"
                class="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center text-muted hover:text-ink"
              >
                <CloseIcon size={15} />
              </button>
            </Show>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <div>
              <label for={sortSelectId} class="sr-only">
                並び替え
              </label>
              <select
                id={sortSelectId}
                value={sortKey()}
                onChange={(e) => setSortKey(e.currentTarget.value as SortKey)}
                class="h-9 rounded-md border border-line bg-surface px-2.5 text-xs text-ink"
              >
                <option value="ruby">五十音順</option>
                <option value="popular">人気順</option>
                <option value="trending">週間人気順</option>
                <option value="favorites">お気に入り順</option>
                <option value="stream">配信順</option>
                <option value="newest">新着順</option>
                <option value="duration">短い順</option>
              </select>
            </div>

            <button
              type="button"
              aria-pressed={onlyFavorites() ? 'true' : 'false'}
              onClick={() => setOnlyFavorites((v) => !v)}
              class={
                onlyFavorites()
                  ? 'btn-subtle btn-active !h-9 !py-0 !text-xs'
                  : 'btn-subtle !h-9 !py-0 !text-xs'
              }
            >
              <StarIcon size={13} filled={onlyFavorites()} class="text-[var(--fav)]" />
              <span>お気に入り</span>
              <span class="tabular-nums">{favorites().size}</span>
            </button>
          </div>
        </div>

        <Show when={!props.hideTagFilter}>
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="タグで絞り込む">
            <button
              type="button"
              aria-pressed={selectedTags().length === 0 ? 'true' : 'false'}
              onClick={() => setSelectedTags([])}
              class={selectedTags().length === 0 ? 'tag-chip tag-chip-on' : 'tag-chip'}
            >
              すべて
            </button>
            <For each={props.tags}>
              {(tag) => {
                const isSelected = () => selectedTags().includes(tag.id);
                return (
                  <button
                    type="button"
                    aria-pressed={isSelected() ? 'true' : 'false'}
                    onClick={() => toggleTag(tag.id)}
                    class={isSelected() ? 'tag-chip tag-chip-on' : 'tag-chip'}
                  >
                    <span>{tag.title}</span>
                    <span class="tabular-nums opacity-90">{tag.count}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>
      </div>

      {/* Count & Playback Controls */}
      <div class="mt-5 flex flex-wrap items-center justify-between gap-2 sm:mt-6">
        <div class="flex items-center gap-2.5 text-xs text-muted">
          <p aria-live="polite" class="tabular-nums">
            <span class="font-semibold text-ink">{filteredVoices().length}</span>
            <span> / {props.voices.length} 件</span>
          </p>
          <Show when={hasActiveFilter()}>
            <button
              type="button"
              onClick={resetFilters}
              class="text-accent hover:underline"
            >
              リセット
            </button>
          </Show>
        </div>

        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="音声再生コントロール">
          <button
            type="button"
            onClick={handlePlayRandom}
            disabled={filteredVoices().length === 0}
            class="btn-primary !py-1.5 !text-xs"
          >
            <ShuffleIcon size={13} />
            <span>ランダム</span>
          </button>

          <button
            type="button"
            onClick={cyclePlayMode}
            title={playModeMeta().title}
            aria-label={`再生モード: ${playModeMeta().label}`}
            class={
              playMode() === 'single'
                ? 'btn-subtle !py-1.5 !text-xs'
                : 'btn-subtle btn-active !py-1.5 !text-xs'
            }
          >
            <Show when={playMode() === 'sequential'} fallback={<LayersIcon size={13} />}>
              <RepeatIcon size={13} />
            </Show>
            <span>{playModeMeta().label}</span>
          </button>

          <Show when={playback().isPlaying}>
            <button
              type="button"
              onClick={() => audioEngine.stopAll(false)}
              class="btn-subtle border-[var(--danger)] !py-1.5 !text-xs text-[var(--danger)]"
            >
              <StopIcon size={12} />
              <span>停止</span>
            </button>
          </Show>
        </div>
      </div>

      {/* Shared SVG Sprite */}
      <svg class="hidden" aria-hidden="true">
        <defs>
          <symbol
            id="vb-star"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5-4.7-4.6 6.5-.9L12 2.5Z" />
          </symbol>
          <symbol
            id="vb-star-on"
            viewBox="0 0 24 24"
            fill="currentColor"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5-4.7-4.6 6.5-.9L12 2.5Z" />
          </symbol>
          <symbol
            id="vb-info"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M7 17 17 7" />
            <path d="M8 7h9v9" />
          </symbol>
        </defs>
      </svg>

      {/* Voice Buttons */}
      <Show
        when={filteredVoices().length > 0}
        fallback={
          <div class="mt-3 w-full rounded-md border border-dashed border-line bg-surface px-6 py-12 text-center">
            <p class="text-sm text-muted">一致するボイスがありません。</p>
            <button type="button" onClick={resetFilters} class="btn-primary mt-3">
              すべて表示
            </button>
          </div>
        }
      >
        <div class="vc-list mt-3">
          <For each={filteredVoices()}>
            {(voice) => {
              const isPlaying = () => playback().playingSlugs.has(voice.slug);
              const isFav = () => favorites().has(voice.slug);
              const hasAnyStat =
                (voice.playsAll ?? 0) > 0 ||
                (voice.plays7d ?? 0) > 0 ||
                (voice.favoriteCount ?? 0) > 0;
              const statNode = hasAnyStat
                ? () => {
                    if (!showStatBadge()) return null;
                    const label = formatSortBadge(voice);
                    return label ? (
                      <span class="ml-auto shrink-0 pl-1 text-[11px] tabular-nums text-muted">
                        {label}
                      </span>
                    ) : null;
                  }
                : null;

              return (
                <div class={isPlaying() ? 'vc vc-playing' : 'vc'}>
                  <button
                    type="button"
                    onPointerDown={() => audioEngine.prefetch(voice)}
                    onClick={() => audioEngine.play(voice)}
                    class="vc-play"
                  >
                    <Show when={isPlaying()}>
                      <span
                        class="inline-flex h-3.5 items-end gap-0.5 text-accent"
                        aria-hidden="true"
                      >
                        <span class="animate-voice-bar-1 h-full w-0.5 bg-current" />
                        <span class="animate-voice-bar-2 h-full w-0.5 bg-current" />
                        <span class="animate-voice-bar-3 h-full w-0.5 bg-current" />
                      </span>
                    </Show>
                    <span class="break-words">{voice.text}</span>
                    {statNode}
                  </button>

                  <div class="vc-act">
                    <button
                      type="button"
                      aria-label={
                        isFav()
                          ? `「${voice.text}」をお気に入りから解除`
                          : `「${voice.text}」をお気に入りに追加`
                      }
                      aria-pressed={isFav() ? 'true' : 'false'}
                      onClick={(e) => toggleFavorite(voice.slug, e)}
                      class={isFav() ? 'vc-fav vc-fav-on' : 'vc-fav'}
                    >
                      <svg width="13" height="13" aria-hidden="true">
                        <use href={isFav() ? '#vb-star-on' : '#vb-star'} />
                      </svg>
                    </button>
                    <a
                      href={`/voices/${voice.slug}/`}
                      aria-label={`「${voice.text}」の詳細ページ`}
                      title="詳細を見る"
                      class="vc-info"
                    >
                      <svg width="13" height="13" aria-hidden="true">
                        <use href="#vb-info" />
                      </svg>
                    </a>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      <VoicePlayerBar
        playback={playback()}
        mode={playMode()}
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
