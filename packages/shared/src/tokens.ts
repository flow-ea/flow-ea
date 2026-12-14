/**
 * Every colour the interface uses, for both themes. The web app sets them as CSS variables, and the documentation
 * site (16.6) maps them onto Starlight's, so both look alike. theme.test.ts in the web app checks their contrast against N9.
 */
export const TOKENS = {
  light: {
    bg: '#f5f6f8', panel: '#ffffff', panel2: '#fafbfc', text: '#1f2937', muted: '#5b6472', line: '#d9dee5', control: '#808998',
    accent: '#2456c9', accentHover: '#1c46a6', accentText: '#ffffff', accentSoft: '#e6ecfa', error: '#b42318',
    noticeBg: '#eef3ff', noticeLine: '#c8d6f7', canvas: '#f7f8fa', grid: '#c4cad3', edge: '#56606e', button: '#f3f4f6', buttonHover: '#e6e8ec',
  },
  dark: {
    bg: '#12151a', panel: '#1b2027', panel2: '#222831', text: '#e7eaee', muted: '#a3acb9', line: '#343b46', control: '#778191',
    accent: '#7ea6ff', accentHover: '#9bbbff', accentText: '#0e1420', accentSoft: '#233153', error: '#ff8a80',
    noticeBg: '#1e2a44', noticeLine: '#33466e', canvas: '#0f1216', grid: '#3a414c', edge: '#aab3c0', button: '#2a313b', buttonHover: '#343c48',
  },
} as const;
