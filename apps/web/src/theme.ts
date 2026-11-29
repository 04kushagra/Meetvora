/**
 * Design tokens — the single source of truth for the UI.
 * Colours sampled from the reference screenshots in docs/images/.
 * Every component must read from here; no hardcoded hex values elsewhere.
 */
export const colors = {
  /** Primary CTA orange (buttons, logo, active rings). */
  primary: '#d73900',
  primaryHover: '#b52f00',
  primarySoft: '#fff1e9',
  /** Dark card surface (live preview, demo card, dark themes). */
  dark: '#1e1e21',
  darkSoft: '#2a2a2e',
  /** Warm cream background (landing hero). */
  cream: '#fffaf4',
  /** Neutral surfaces. */
  surface: '#ffffff',
  subtle: '#fbfbfb',
  tabBar: '#f4f4f5',
  border: '#ececec',
  borderStrong: '#d9d9dc',
  /** Text. */
  text: '#17181a',
  muted: '#6b6f76',
  faint: '#9aa0a6',
  /** Feedback. */
  danger: '#c62828',
  success: '#1a7f37',
  onPrimary: '#ffffff',
  onDark: '#f5f5f6',
  onDarkMuted: '#a9aab0',
} as const;

export const radii = {
  sm: '6px',
  md: '10px',
  lg: '14px',
  xl: '18px',
  pill: '999px',
} as const;

export const space = {
  xs: '0.25rem',
  sm: '0.5rem',
  md: '0.75rem',
  lg: '1rem',
  xl: '1.5rem',
  xxl: '2.5rem',
} as const;

export const font = {
  body: "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
} as const;

export const shadow = {
  card: '0 1px 2px rgba(16, 17, 19, 0.04), 0 4px 16px rgba(16, 17, 19, 0.05)',
  pop: '0 6px 24px rgba(16, 17, 19, 0.10)',
} as const;

/** Canonical breakpoint helper (used via global.css media queries too). */
export const breakpoints = {
  mobile: '640px',
} as const;
