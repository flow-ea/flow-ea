import { describe, expect, it } from 'vitest';
import { contrast, legibleColour, TOKENS } from './theme';

describe.each(['light', 'dark'] as const)('%s theme meets WCAG 2.2 AA (N9)', (name) => {
  const t = TOKENS[name];
  it.each([
    ['text on panel', t.text, t.panel], ['text on page', t.text, t.bg], ['text on inset', t.text, t.panel2],
    ['text on canvas', t.text, t.canvas], ['text on button', t.text, t.button], ['text on hovered button', t.text, t.buttonHover],
    ['muted on panel', t.muted, t.panel], ['muted on page', t.muted, t.bg], ['muted on inset', t.muted, t.panel2],
    ['accent on panel', t.accent, t.panel], ['accent on soft accent', t.accent, t.accentSoft], ['accent on page', t.accent, t.bg],
    ['primary button', t.accentText, t.accent], ['hovered primary button', t.accentText, t.accentHover],
    ['error on panel', t.error, t.panel], ['error on inset', t.error, t.panel2], ['text on notice', t.text, t.noticeBg],
  ])('%s has 4.5:1 for text', (_label, a, b) => {
    expect(contrast(a, b)).toBeGreaterThanOrEqual(4.5);
  });
  it.each([
    ['control border on panel', t.control, t.panel], ['control border on inset', t.control, t.panel2],
    ['line on canvas', t.edge, t.canvas],
  ])('%s has 3:1 for controls', (_label, a, b) => {
    expect(contrast(a, b)).toBeGreaterThanOrEqual(3);
  });
});

describe('legibleColour', () => {
  it.each(['#ffff00', '#000000', '#ffffff', '#808080', '#3366cc', '#101010', '#f0f0f0'])('makes %s visible on both themes', (hex) => {
    expect(contrast(legibleColour(hex, TOKENS.light.panel), TOKENS.light.panel)).toBeGreaterThanOrEqual(3);
    expect(contrast(legibleColour(hex, TOKENS.dark.panel), TOKENS.dark.panel)).toBeGreaterThanOrEqual(3);
  });
  it('leaves an already visible colour alone', () => {
    expect(legibleColour('#2563eb', TOKENS.light.panel)).toBe('#2563eb');
  });
});
