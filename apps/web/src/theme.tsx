import { useEffect, useState } from 'react';
import { TOKENS } from '@flow-ea/shared';
import { tr } from './i18n';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

/** Every colour the interface uses, for both themes, shared with the documentation site (16.6). */
export { TOKENS };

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
