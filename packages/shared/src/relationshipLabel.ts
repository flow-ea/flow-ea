import { z } from 'zod';

/** The longest label a relationship can be given on diagrams (3.37). */
export const RELATIONSHIP_LABEL_MAX = 50;

/** A relationship's own label. Empty, or only spaces, clears it, so its type's name shows again. */
export const relationshipLabel = z.string().trim()
  .max(RELATIONSHIP_LABEL_MAX, `Keep the label to ${RELATIONSHIP_LABEL_MAX} characters or fewer`)
  .nullable()
  .transform((v) => (v ? v : null));

/** What a line says on a diagram: its own label when it has one, otherwise its type's name. */
export const lineLabelOf = (relationship: { label?: string | null }, type: { name: string }) => relationship.label || type.name;
