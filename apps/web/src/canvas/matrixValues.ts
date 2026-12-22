import type { AttributeType } from '@flow-ea/shared';

/** The attribute a matrix's cells show (3.44), as the API gives it. */
export interface CellAttribute { id: string; key: string; name: string; type: AttributeType; options: string[]; unit: string | null }

/**
 * Colours for the values of a single select, in the order the metamodel lists its options, so that the
 * same option keeps its colour and an ordered list such as Low, Medium, High reads in order. Past the
 * last, they start again. Mid tones, laid under the text at part strength, read in both themes.
 */
export const VALUE_COLOURS = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#76b7b2', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'] as const;
const YES = '#59a14f';
const NO = '#bab0ac';
/** The colour of the number scale, from faint at the lowest value on show to strong at the highest. */
export const SCALE_COLOUR = '#4e79a7';
const FAINT = 0.12;
const STRONG = 0.75;
const OPTION_STRENGTH = 0.5;

/** A colour at part strength, as a CSS colour. */
export function tint(hex: string, strength: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(strength * 100) / 100})`;
}

/** What one cell shows of its value: the text, and its background if the attribute is coloured. */
export interface CellPaint { text: string; background?: string }

export type Legend =
  | { kind: 'options'; entries: { label: string; background: string }[] }
  | { kind: 'scale'; low: number; high: number; from: string; to: string };

export const isColoured = (type: AttributeType) => type === 'single_select' || type === 'boolean' || type === 'number';

/**
 * How a matrix paints the values on show. Numbers are scaled between the lowest and highest value on the
 * page, since only that much is read. `words` turns a value into text: yes and no, a name for a member
 * or an object, or a short link, as the rest of the app shows them.
 */
export function paintValues(attribute: CellAttribute, values: readonly unknown[], words: (value: unknown) => string): { paint: (value: unknown) => CellPaint; legend: Legend | null } {
  switch (attribute.type) {
    case 'single_select': {
      const colourOf = (v: unknown) => {
        const i = attribute.options.indexOf(String(v));
        return i < 0 ? undefined : tint(VALUE_COLOURS[i % VALUE_COLOURS.length]!, OPTION_STRENGTH);
      };
      return {
        paint: (v) => ({ text: words(v), ...withBackground(colourOf(v)) }),
        legend: { kind: 'options', entries: attribute.options.map((o) => ({ label: o, background: colourOf(o)! })) },
      };
    }
    case 'boolean': {
      const colourOf = (v: unknown) => tint(v ? YES : NO, OPTION_STRENGTH);
      return {
        paint: (v) => ({ text: words(v), background: colourOf(v === true) }),
        legend: { kind: 'options', entries: [true, false].map((v) => ({ label: words(v), background: colourOf(v) })) },
      };
    }
    case 'number': {
      const numbers = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (numbers.length === 0) return { paint: (v) => ({ text: words(v) }), legend: null };
      const low = Math.min(...numbers);
      const high = Math.max(...numbers);
      const strength = (v: number) => (high === low ? STRONG : FAINT + ((v - low) / (high - low)) * (STRONG - FAINT));
      return {
        paint: (v) => ({ text: words(v), ...withBackground(typeof v === 'number' ? tint(SCALE_COLOUR, strength(v)) : undefined) }),
        legend: { kind: 'scale', low, high, from: tint(SCALE_COLOUR, FAINT), to: tint(SCALE_COLOUR, STRONG) },
      };
    }
    default:
      return { paint: (v) => ({ text: words(v) }), legend: null };
  }
}

const withBackground = (background: string | undefined) => (background ? { background } : {});
