import type { CSSProperties } from 'react';

const dot = (x: number, y: number) => `M${x} ${y}h.01`;
const ring = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 -${2 * r} 0`;

/** One outline icon set: 24px grid, 1.75px round strokes, always currentColor. */
const PATHS = {
  briefing: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M8 8h8M8 12h8M8 16h4',
  bookmark: 'M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4z',
  compare: 'M12 4v16M4 7h5M4 11h5M4 15h3M15 7h5M15 11h3M15 15h5',
  archive: 'M4 5h16v4H4zM6 9v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9M10 13h4',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  ban: ring(12, 12, 8.5) + 'M6 6l12 12',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4',
  branch: ring(6, 6, 2) + ring(6, 18, 2) + ring(18, 8, 2) + 'M6 8v8M18 10c0 4-6 3-11 6',
  chat: 'M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  chevronDown: 'm6 9.500 6 6 6-6',
  close: 'M6 6l12 12M18 6 6 18',
  cloudCheck: 'M7 19a4.500 4.500 0 0 1-.5-8.970A6 6 0 0 1 18 10.500a4.250 4.250 0 0 1-.500 8.500zM9 14l2.200 2.200L15 12.500',
  cloudOff: 'M7 19a4.500 4.500 0 0 1-.5-8.970A6 6 0 0 1 18 10.500a4.250 4.250 0 0 1-.500 8.500zM4 4l16 16',
  cloudUp: 'M7 19a4.500 4.500 0 0 1-.5-8.970A6 6 0 0 1 18 10.500a4.250 4.250 0 0 1-.500 8.500M12 20v-7M9 15.500l3-3 3 3',
  code: 'M8.500 7 3.500 12l5 5M15.500 7l5 5-5 5',
  compose: 'M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M18.4 2.9a1.9 1.9 0 0 1 2.7 2.7L12.5 14.2 9 15l.8-3.5z',
  copy: 'M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
  download: 'M12 4v11M7.500 11l4.500 4 4.500-4M5 19h14',
  edit: 'M16.500 4.500a2.100 2.100 0 0 1 3 3L8.500 18.500 4 20l1.500-4.500z',
  erase: 'M9 19h11M4.500 14.500l9-9a2 2 0 0 1 2.800 0l2.700 2.700a2 2 0 0 1 0 2.800l-8 8H9z',
  external: 'M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4',
  file: 'M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13 3v6h6M9 13h6M9 17h4',
  filter: 'M4 7h16M7 12h10M10 17h4',
  install: 'M12 4H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2M8 21h8M17 3v7M14 7.500l3 3 3-3',
  keyboard: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z' + dot(7, 10) + dot(11, 10) + dot(15, 10) + 'M8 14h8',
  lifebuoy: ring(12, 12, 8.5) + ring(12, 12, 3.5) + 'M6 6l3.500 3.500M18 6l-3.500 3.500M6 18l3.500-3.500M18 18l-3.500-3.500',
  link: 'M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z',
  more: dot(5, 12) + dot(12, 12) + dot(19, 12),
  paperclip: 'm20 11-8.500 8.500a5 5 0 0 1-7-7L13 4a3.300 3.300 0 0 1 4.700 4.700l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400L14.500 7',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  plus: 'M12 5v14M5 12h14',
  print: 'M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M7 14h10v6H7z',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
  search: ring(11, 11, 7) + 'M20 20l-4-4',
  share: 'M12 15V4M8 7.500l4-4 4 4M7 11H6a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16',
  sliders: ring(16, 7, 2) + ring(8, 17, 2) + 'M4 7h10M18 7h2M4 17h2M10 17h10',
  stop: 'M8 8h8v8H8z',
  sun: ring(12, 12, 4) + 'M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400',
  thumbDown: 'M7 13V4H4v9zM7 13l4 7a2 2 0 0 0 2-2v-4h5.500a2 2 0 0 0 2-2.300l-1-6a2 2 0 0 0-2-1.700H7',
  thumbUp: 'M7 11v9H4v-9zM7 11l4-7a2 2 0 0 1 2 2v4h5.500a2 2 0 0 1 2 2.300l-1 6a2 2 0 0 1-2 1.700H7',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  troubleshoot: ring(6, 6, 2.5) + ring(18, 18, 2.5) + 'M8.500 6H14a4 4 0 0 1 0 8h-4a4 4 0 0 0 0 4h5.500',
  usage: 'M5 19v-6M12 19V5M19 19v-9',
  user: ring(12, 8, 4) + 'M4.500 20a7.500 7.500 0 0 1 15 0',
  volumeOff: 'M11 5 6.500 9H3v6h3.500L11 19zM15.500 9.500l5 5M20.500 9.500l-5 5',
  volume: 'M11 5 6.500 9H3v6h3.500L11 19zM15 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
} as const;

export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 18, className, style }: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    stroke="currentColor"
    strokeWidth={name === 'more' ? 2.75 : 1.75}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className={className}
    // Inline because the host forum ships `svg { fill: currentColor }`, which
    // outranks a fill attribute and turns every outline into a blob.
    style={{ flexShrink: 0, fill: name === 'stop' ? 'currentColor' : 'none', ...style }}
  >
    <path d={PATHS[name]} />
  </svg>
);

/** The four-colour WindowsForum mark from the vector logo, without its plate. */
export const BrandMark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="15.9 7.8 48.7 49.4" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
    <path fill="#f54e25" d="M15.9 7.8H39v23.4H15.9z" />
    <path fill="#81b800" d="M64.6 31.2H41.5V7.8H49c8.6 0 15.6 7 15.6 15.6z" />
    <path fill="#01a4ee" d="M15.9 33.8H39v23.4h-7.5c-8.6 0-15.6-7-15.6-15.6z" />
    <path fill="#ffb902" d="M41.5 33.8h23.1v23.4H41.5z" />
  </svg>
);
