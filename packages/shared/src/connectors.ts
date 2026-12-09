import { z } from 'zod';
import type { Metamodel } from './metamodel.js';

/**
 * What an import from LeanIX needs the metamodel to hold. The attributes live on the root type, or on the 12 top-level
 * fact sheet types, and subtypes inherit them. The fixed keys are how an import finds them, and
 * the link is also how a later import recognises an object it brought in before.
 */
/** The template that brings LeanIX into an organisation. Until it is applied, nothing mentions LeanIX (12.8). */
export const LEANIX_TEMPLATE = 'leanix-v4';
export const usesLeanix = (m: Pick<Metamodel, 'templates'> | undefined): boolean => !!m?.templates?.includes(LEANIX_TEMPLATE);

export const LEANIX_LINK_ATTRIBUTE = { key: 'leanix_fact_sheet', name: 'LeanIX fact sheet', type: 'url' } as const;
export const LEANIX_DESCRIPTION_ATTRIBUTE = { key: 'description', name: 'Description', type: 'long_text' } as const;
export const LEANIX_ATTRIBUTES = [LEANIX_DESCRIPTION_ATTRIBUTE, LEANIX_LINK_ATTRIBUTE];
export const LEANIX_OBJECT_TYPES = [
  'Objective', 'Platform', 'Initiative', 'Organization', 'Business Capability', 'Business Context',
  'Data Object', 'Application', 'Interface', 'Provider', 'IT Component', 'Tech Category',
] as const;

export interface LeanixMetamodelGaps {
  missingTypes: string[];
  missingAttributes: { type: string; attribute: string }[];
}

/** What stops this metamodel taking a LeanIX import. Nothing in either list means it is suitable (12.9). */
export function leanixMetamodelGaps(m: Pick<Metamodel, 'objectTypes'>): LeanixMetamodelGaps {
  const gaps: LeanixMetamodelGaps = { missingTypes: [], missingAttributes: [] };
  for (const name of LEANIX_OBJECT_TYPES) {
    const type = m.objectTypes.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!type) { gaps.missingTypes.push(name); continue; }
    for (const a of LEANIX_ATTRIBUTES) {
      if (!type.attributes.some((d) => d.key === a.key && d.type === a.type)) gaps.missingAttributes.push({ type: name, attribute: a.name });
    }
  }
  return gaps;
}

/** Accepts an address however it was copied, such as a full page URL, and keeps the scheme and host. */
export function normaliseLeanixUrl(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export const leanixSettingsInput = z.object({
  url: z.string().trim().min(1, 'Enter the LeanIX URL').max(500),
  workspace: z.string().trim().min(1, 'Enter the workspace').max(200).regex(/^[^/\s]+$/, 'Enter the workspace name, as it appears in the LeanIX address'),
  /** Left out, the saved token stays. It is never sent back. */
  token: z.string().trim().min(1).max(4000).optional(),
}).strict();

/** The connection as anyone may see it. The token itself never leaves the API. */
export interface LeanixSettings { url: string; workspace: string; tokenSet: boolean; updatedAt: string }

export interface LeanixImportStatus extends LeanixMetamodelGaps {
  configured: boolean;
  /** No missing types: what is missing can be added for the Administrator. */
  canAddAttributes: boolean;
  url: string | null;
  workspace: string | null;
}

export interface LeanixPreviewItem {
  id: string; label: string;
  /** The objects a relationship joins. It can only be chosen while both are being imported (12.10). */
  ends?: [string, string];
}
export interface LeanixPreviewGroup { id: string; label: string; items: LeanixPreviewItem[] }
export interface LeanixPreview {
  url: string; workspace: string; readAt: string;
  objectGroups: LeanixPreviewGroup[];
  relationshipGroups: LeanixPreviewGroup[];
  /** Found in LeanIX with nowhere to go in this metamodel, so they cannot be chosen. */
  unmapped: { label: string; count: number }[];
}
