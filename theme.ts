// Shared design tokens for Zyra, sourced from CLAUDE.md's design spec.
// Keep the app calm and consistent by pulling colors, type, and spacing from here
// rather than hardcoding values in screens/components.

export const colors = {
  background: '#F5F5F5',
  white: '#FFFFFF',
  black: '#000000',
  border: '#000000',
  text: '#000000',
  // Secondary text and decorative elements are black at 50% opacity —
  // there is no separate gray in the palette.
  muted: 'rgba(0, 0, 0, 0.5)',
} as const;

export const radii = {
  pill: 999,
  card: 24,
} as const;

export const borderWidths = {
  thin: 1,
  regular: 2,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

// Font family keys registered via useFonts() in app/_layout.tsx — reference
// these instead of hardcoding font family strings in screens/components.
export const fonts = {
  // Bebas Neue: bold condensed/compressed display face, headings (all caps).
  heading: 'BebasNeue-Regular',
  // Haskoy Bold: labels and buttons.
  labelBold: 'Haskoy-Bold',
  // Haskoy ExtraBold: extra emphasis.
  extraBold: 'Haskoy-ExtraBold',
  // Haskoy Bold is also the body weight — there is no separate regular weight in this design.
  body: 'Haskoy-Bold',
} as const;

export const typography = {
  heading: {
    fontFamily: fonts.heading,
    fontSize: 32,
    lineHeight: 36,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
  },
  headingSm: {
    fontFamily: fonts.heading,
    fontSize: 20,
    lineHeight: 24,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
  },
  body: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 22,
  },
  bodySm: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
  },
  label: {
    fontFamily: fonts.labelBold,
    fontSize: 12,
    lineHeight: 16,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
  },
  buttonLabel: {
    fontFamily: fonts.labelBold,
    fontSize: 16,
    lineHeight: 20,
  },
  emphasis: {
    fontFamily: fonts.extraBold,
    fontSize: 16,
    lineHeight: 20,
  },
} as const;

export const theme = {
  colors,
  radii,
  borderWidths,
  spacing,
  fonts,
  typography,
} as const;

export type Theme = typeof theme;

export default theme;
