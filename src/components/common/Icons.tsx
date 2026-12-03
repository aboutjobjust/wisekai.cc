import type { Component } from 'solid-js';

interface IconProps {
  class?: string;
  size?: number;
}

const base = (size = 20) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '2',
  'stroke-linecap': 'round' as const,
  'stroke-linejoin': 'round' as const,
  'aria-hidden': 'true' as const,
});

export const SearchIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 18)} class={p.class}>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);

export const PlayIcon: Component<IconProps> = (p) => (
  <svg
    width={p.size ?? 18}
    height={p.size ?? 18}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    class={p.class}
  >
    <path d="M8 5.14v13.72a1 1 0 0 0 1.53.85l11.02-6.86a1 1 0 0 0 0-1.7L9.53 4.29A1 1 0 0 0 8 5.14Z" />
  </svg>
);

export const PauseIcon: Component<IconProps> = (p) => (
  <svg
    width={p.size ?? 18}
    height={p.size ?? 18}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    class={p.class}
  >
    <rect x="6" y="4" width="4" height="16" rx="1" />
    <rect x="14" y="4" width="4" height="16" rx="1" />
  </svg>
);

export const StopIcon: Component<IconProps> = (p) => (
  <svg
    width={p.size ?? 18}
    height={p.size ?? 18}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    class={p.class}
  >
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </svg>
);

export const StarIcon: Component<IconProps & { filled?: boolean }> = (p) => (
  <svg
    {...base(p.size ?? 16)}
    fill={p.filled ? 'currentColor' : 'none'}
    class={p.class}
  >
    <path d="M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5-4.7-4.6 6.5-.9L12 2.5Z" />
  </svg>
);

export const ShuffleIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 16)} class={p.class}>
    <path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22" />
    <path d="m18 2 4 4-4 4" />
    <path d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2" />
    <path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8" />
    <path d="m18 14 4 4-4 4" />
  </svg>
);

export const VolumeIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 18)} class={p.class}>
    <path d="M11 5 6 9H2v6h4l5 4V5Z" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </svg>
);

export const VolumeMuteIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 18)} class={p.class}>
    <path d="M11 5 6 9H2v6h4l5 4V5Z" />
    <path d="m22 9-6 6" />
    <path d="m16 9 6 6" />
  </svg>
);

export const CloseIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 18)} class={p.class}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

export const ExternalLinkIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 15)} class={p.class}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);

export const XLogoIcon: Component<IconProps> = (p) => (
  <svg
    width={p.size ?? 16}
    height={p.size ?? 16}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    class={p.class}
  >
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);

export const LayersIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 16)} class={p.class}>
    <path d="m12 2 10 5-10 5L2 7l10-5Z" />
    <path d="m2 17 10 5 10-5" />
    <path d="m2 12 10 5 10-5" />
  </svg>
);

export const RepeatIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 16)} class={p.class}>
    <path d="m17 2 4 4-4 4" />
    <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
    <path d="m7 22-4-4 4-4" />
    <path d="M21 13v1a4 4 0 0 1-4 4H3" />
  </svg>
);

export const CopyIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 16)} class={p.class}>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
);

export const CheckIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 16)} class={p.class}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

export const InfoIcon: Component<IconProps> = (p) => (
  <svg {...base(p.size ?? 15)} class={p.class}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
);
