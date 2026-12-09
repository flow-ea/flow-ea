/**
 * Data model ends (1.19, 3.23). A relationship type with the flag on keeps a cardinality for each end of
 * each relationship in two single select attributes, so they can be set anywhere attributes can, and
 * diagrams draw them as crow's foot ends in place of arrowheads.
 */
export const DATA_MODEL_ENDS = ['Zero or one', 'Exactly one', 'Zero or many', 'One or many'] as const;
export type DataModelEnd = (typeof DATA_MODEL_ENDS)[number];

export const DATA_MODEL_ATTRIBUTES = {
  source: { key: 'source_cardinality', name: 'Source cardinality' },
  target: { key: 'target_cardinality', name: 'Target cardinality' },
} as const;

export const DATA_MODEL_ATTRIBUTE_KEYS: readonly string[] = [DATA_MODEL_ATTRIBUTES.source.key, DATA_MODEL_ATTRIBUTES.target.key];

const isEnd = (v: unknown): v is DataModelEnd => typeof v === 'string' && (DATA_MODEL_ENDS as readonly string[]).includes(v);

/** The ends of one relationship. An end not set, or set to a value that is not a cardinality, is null. */
export function dataModelEnds(attributes: Record<string, unknown>): { source: DataModelEnd | null; target: DataModelEnd | null } {
  const source = attributes[DATA_MODEL_ATTRIBUTES.source.key];
  const target = attributes[DATA_MODEL_ATTRIBUTES.target.key];
  return { source: isEnd(source) ? source : null, target: isEnd(target) ? target : null };
}

/** Words one reading of a relationship. The web app passes its own, in the interface's language (19.1). */
export type DataModelPhrase = (parts: { from: string; verb: string; end: string; to: string }) => string;

/**
 * Reads a relationship as a sentence, such as "Each Customer places one or many Order". The cardinality
 * at the target end says how many targets one source has, and the source end the reverse.
 */
export function dataModelSentences(
  r: { name: string; inverseName: string },
  sourceName: string, targetName: string,
  ends: { source: DataModelEnd | null; target: DataModelEnd | null },
  phrase: DataModelPhrase = ({ from, verb, end, to }) => `Each ${from} ${verb} ${end} ${to}`,
): string[] {
  const lower = (e: DataModelEnd) => e.toLowerCase();
  return [
    ...(ends.target ? [phrase({ from: sourceName, verb: r.name, end: lower(ends.target), to: targetName })] : []),
    ...(ends.source ? [phrase({ from: targetName, verb: r.inverseName, end: lower(ends.source), to: sourceName })] : []),
  ];
}
