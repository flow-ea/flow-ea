import { useEffect, useState } from 'react';
import { tr } from './i18n';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

/** Every colour the interface uses, for both themes. tokens.test.ts checks their contrast against N9. */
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

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/**
 * Keeps a metamodel colour visible on the current background by moving it towards black or white
 * only as far as needed. Administrators choose any colour, so legibility cannot rely on their choice.
 */
export function legibleColour(hex: string, background: string, minimum = 3): string {
  if (contrast(hex, background) >= minimum) return hex;
  const towards = luminance(background) > 0.5 ? 0 : 255;
  const channel = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  for (let step = 0.1; step <= 1; step += 0.1) {
    const mixed = `#${[1, 3, 5].map((i) => Math.round(channel(i) + (towards - channel(i)) * step).toString(16).padStart(2, '0')).join('')}`;
    if (contrast(mixed, background) >= minimum) return mixed;
  }
  return towards === 0 ? '#000000' : '#ffffff';
}

const KEY = 'flow-ea.theme';
const systemTheme = (): Theme => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function apply(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  for (const [name, value] of Object.entries(TOKENS[theme])) root.style.setProperty(`--${name}`, value);
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(() => (localStorage.getItem(KEY) as ThemeChoice | null) ?? 'system');
  const [system, setSystem] = useState<Theme>(systemTheme);
  const theme: Theme = choice === 'system' ? system : choice;

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => setSystem(systemTheme());
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, []);
  useEffect(() => { apply(theme); }, [theme]);

  const choose = (next: ThemeChoice) => {
    localStorage.setItem(KEY, next);
    setChoice(next);
    // Other mounted selectors follow through this event.
    window.dispatchEvent(new CustomEvent('flow-ea-theme', { detail: next }));
  };
  useEffect(() => {
    const listener = (e: Event) => setChoice((e as CustomEvent<ThemeChoice>).detail);
    window.addEventListener('flow-ea-theme', listener);
    return () => window.removeEventListener('flow-ea-theme', listener);
  }, []);
  return { theme, choice, choose };
}

export function ThemeSelect() {
  const { choice, choose } = useTheme();
  return (
    <label className="switcher">
      <span className="sr-only">{tr('Theme')}</span>
      <select value={choice} onChange={(e) => choose(e.target.value as ThemeChoice)}>
        <option value="system">{tr('System theme')}</option>
        <option value="light">{tr('Light')}</option>
        <option value="dark">{tr('Dark')}</option>
      </select>
    </label>
  );
}
