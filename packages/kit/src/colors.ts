// The 24 named colours and a few helpers for working with them.

export const COLORS = {
  red: '#e03131',
  rose: '#f783ac',
  orange: '#f76707',
  peach: '#ffc9a3',
  yellow: '#ffd43b',
  gold: '#f2b705',
  green: '#2f9e44',
  lime: '#94d82d',
  teal: '#0c8599',
  mint: '#96f2d7',
  blue: '#1c7ed6',
  navy: '#1b2a6b',
  sky: '#8fd3ff',
  night: '#151a3a',
  purple: '#9c36b5',
  violet: '#7048e8',
  pink: '#ff7eb6',
  cream: '#fff3d6',
  brown: '#8d5524',
  sand: '#e9c98b',
  black: '#1a1a1a',
  grey: '#868e96',
  white: '#ffffff',
  silver: '#ced4da',
} as const;

export type ColorName = keyof typeof COLORS;

export const COLOR_NAMES = Object.keys(COLORS) as ColorName[];

// Each colour and its partner, used when a change is tried "a different way".
export const COLOR_PAIRS: ReadonlyArray<readonly [ColorName, ColorName]> = [
  ['red', 'rose'],
  ['orange', 'peach'],
  ['yellow', 'gold'],
  ['green', 'lime'],
  ['teal', 'mint'],
  ['blue', 'navy'],
  ['sky', 'night'],
  ['purple', 'violet'],
  ['pink', 'cream'],
  ['brown', 'sand'],
  ['black', 'grey'],
  ['white', 'silver'],
];

const HEX = /^#[0-9a-f]{6}$/;

// Returns the stored form of a colour (lower case name or lower case hex), or null if it is not one.
export function normalizeColor(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(COLORS, v)) return v;
  if (HEX.test(v)) return v;
  return null;
}

export function isColor(value: unknown): boolean {
  return typeof value === 'string' && normalizeColor(value) !== null;
}

// Hex for a name, or the hex itself. Unknown values fall back to grey so drawing never fails.
export function toHex(color: string): string {
  const v = normalizeColor(color);
  if (v === null) return COLORS.grey;
  if (v.startsWith('#')) return v;
  return COLORS[v as ColorName];
}

function channels(color: string): [number, number, number] {
  const hex = toHex(color);
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function fromChannels(r: number, g: number, b: number): string {
  const part = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

// Each channel times the factor (0.7 gives the outline colour).
export function shade(color: string, factor: number): string {
  const [r, g, b] = channels(color);
  return fromChannels(r * factor, g * factor, b * factor);
}

// Each channel moved toward white by the given share.
export function tint(color: string, share: number): string {
  const [r, g, b] = channels(color);
  return fromChannels(r + (255 - r) * share, g + (255 - g) * share, b + (255 - b) * share);
}
