import type { TextStyle } from 'react-native';

/**
 * Design tokens of the prototype (docs/tech-stack.md section 7 and the prototype screens 01 to 09).
 * Screens import from here instead of writing hex values or font names.
 */
export const colors = {
  /** App background. */
  ground: '#F3F4F1',
  /** Primary text, filled buttons, selected controls. */
  ink: '#131714',
  /** Cards and sheets. */
  card: '#FFFFFF',
  /** Inset surfaces: icon tiles, info boxes, progress track. */
  surface2: '#E8EBE4',
  /** Text on `ink`. */
  onInk: '#FFFFFF',
  /** Strong secondary text. */
  inkSoft: '#3D4540',
  /** Secondary text. */
  muted: '#5B635E',
  /** Inactive icons and tab labels. */
  faint: '#6B726D',
  /** Unchecked circle, dashed outlines. */
  placeholder: '#9AA19B',
  /** Outlines of secondary buttons and chips. */
  border: '#C9CEC8',
  /** Card outlines when unselected, disabled button background. */
  borderSoft: '#DDE0DB',
  divider: '#EEF0EC',
  tabBorder: '#E3E6E1',
  /** Orange of heading fans, progress dots and highlights. */
  accent: '#EA580C',
  /** Text links. */
  link: '#C2410C',
  warn: '#B45309',
  warnBg: '#FBF3E6',
  error: '#B42318',
  errorBg: '#FBEAE8',
} as const;

export const radii = {
  chip: 8,
  inset: 10,
  tile: 12,
  /** Buttons and info boxes. */
  control: 14,
  card: 16,
  hero: 20,
  pill: 999,
} as const;

export const spacing = {
  /** Side gutter of every screen. */
  gutter: 16,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 20,
} as const;

/**
 * IBM Plex Mono for numbers and technical text, embedded at build time by the expo-font plugin
 * (see app.json and assets/fonts). Custom fonts have no weights on Android, so each weight is
 * its own family.
 */
export const fonts = {
  mono: 'IBMPlexMono-Regular',
  monoMedium: 'IBMPlexMono-Medium',
} as const;

export const text = {
  /** Large page title such as 我的. */
  screenTitle: { fontSize: 28, lineHeight: 36, fontWeight: '700', color: colors.ink },
  /** Hero headline of the onboarding. */
  headline: { fontSize: 26, lineHeight: 34, fontWeight: '700', color: colors.ink },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  body: { fontSize: 15, lineHeight: 24, color: colors.muted },
  small: { fontSize: 13, lineHeight: 20, color: colors.inkSoft },
  caption: { fontSize: 12, lineHeight: 18, color: colors.muted },
  button: { fontSize: 16, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '500', color: colors.muted },
} as const satisfies Record<string, TextStyle>;
