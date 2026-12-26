/** A number with what it is counted in (1.27): a currency sign goes in front, a percent sign directly after, and anything else after a space. */
export function withUnit(text: string, unit: string | null | undefined): string {
  if (!unit || text === '') return text;
  if (/^\p{Sc}$/u.test(unit)) return text.startsWith('-') ? `-${unit}${text.slice(1)}` : `${unit}${text}`;
  return unit === '%' ? `${text}%` : `${text} ${unit}`;
}
