/**
 * The eight predefined card themes (MZ-008).
 * Keys mirror database/migrations/0002_card_themes.sql and
 * apps/api/src/card/card.service.ts CARD_THEME_KEYS — keep in sync.
 * Colours are chosen for readable contrast on every background (MZ-008 AC3).
 */
export type CardTheme = {
  key: string;
  label: string;
  /** Card background. */
  bg: string;
  /** Inner surface (chips, inputs) on the card. */
  surface: string;
  text: string;
  muted: string;
  /** Accent for icons, links and highlights — readable against bg. */
  accent: string;
  border: string;
  dark: boolean;
};

export const CARD_THEMES: CardTheme[] = [
  {
    key: 'graphite',
    label: 'Graphite',
    bg: '#1e1e21',
    surface: '#2a2a2e',
    text: '#f5f5f6',
    muted: '#a9aab0',
    accent: '#ff7a45',
    border: '#3a3a3f',
    dark: true,
  },
  {
    key: 'paper',
    label: 'Paper',
    bg: '#f7f2ea',
    surface: '#ffffff',
    text: '#26221c',
    muted: '#6f6759',
    accent: '#d73900',
    border: '#e6ddcd',
    dark: false,
  },
  {
    key: 'forest',
    label: 'Forest',
    bg: '#10352a',
    surface: '#174636',
    text: '#eaf6f0',
    muted: '#9dc4b4',
    accent: '#5fd6a5',
    border: '#1e5243',
    dark: true,
  },
  {
    key: 'plum',
    label: 'Plum',
    bg: '#3b1224',
    surface: '#4d1a31',
    text: '#fbe9f2',
    muted: '#d3a7bd',
    accent: '#ff8fb8',
    border: '#5c2540',
    dark: true,
  },
  {
    key: 'ocean',
    label: 'Ocean',
    bg: '#0c2f4a',
    surface: '#123f60',
    text: '#e7f3fb',
    muted: '#9dbfd6',
    accent: '#5eb6ef',
    border: '#1b4a6b',
    dark: true,
  },
  {
    key: 'midnight',
    label: 'Midnight',
    bg: '#0d1220',
    surface: '#161d31',
    text: '#e8ebf5',
    muted: '#9aa3c2',
    accent: '#8ea2ff',
    border: '#232b45',
    dark: true,
  },
  {
    key: 'sand',
    label: 'Sand',
    bg: '#e9dcc3',
    surface: '#f6efdf',
    text: '#3a3222',
    muted: '#7a6f57',
    accent: '#a4650f',
    border: '#d6c6a5',
    dark: false,
  },
  {
    key: 'coral',
    label: 'Coral',
    bg: '#fdeee8',
    surface: '#ffffff',
    text: '#4a2417',
    muted: '#96604d',
    accent: '#d73900',
    border: '#f6d9cd',
    dark: false,
  },
];

export function themeByKey(key?: string | null): CardTheme {
  return CARD_THEMES.find((t) => t.key === key) ?? CARD_THEMES[0];
}
