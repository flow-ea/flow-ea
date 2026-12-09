import { isAdministrator } from '@flow-ea/shared';
import { recordChange } from '../changes.js';
import type { Ctx } from '../context.js';
import type { Tx } from '../db.js';

export interface Announcement { enabled: boolean; text: string; updatedAt: string | null }

/**
 * The organisation's announcement (15.10). Only Administrators see its text while it is turned off,
 * so a draft is not shown to anyone before it is meant to be.
 */
export async function getAnnouncement(tx: Tx, ctx: Ctx): Promise<Announcement> {
  const { rows: [r] } = await tx.query(
    'SELECT announcement_enabled AS enabled, announcement_text AS text, announcement_updated_at AS "updatedAt" FROM app.organisations WHERE id = $1',
    [ctx.orgId],
  );
  const a: Announcement = { enabled: r.enabled, text: r.text, updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null };
  return a.enabled || isAdministrator(ctx.roles) ? a : { enabled: false, text: '', updatedAt: null };
}

/** Turning it on or changing its text shows it again to everyone, even those who dismissed it (15.10). */
export async function setAnnouncement(tx: Tx, ctx: Ctx, next: { enabled: boolean; text: string }): Promise<Announcement> {
  const before = await getAnnouncement(tx, ctx);
  const changed = before.enabled !== next.enabled || before.text !== next.text;
  if (!changed) return before;
  const shownAgain = next.enabled && (!before.enabled || before.text !== next.text);
  await tx.query(
    `UPDATE app.organisations SET announcement_enabled = $2, announcement_text = $3,
       announcement_updated_at = CASE WHEN $4::boolean THEN now() ELSE announcement_updated_at END WHERE id = $1`,
    [ctx.orgId, next.enabled, next.text, shownAgain],
  );
  await recordChange(tx, ctx, {
    kind: 'organisation', id: ctx.orgId, action: 'updated',
    before: { announcementEnabled: before.enabled, announcementText: before.text },
    after: { announcementEnabled: next.enabled, announcementText: next.text },
  });
  return getAnnouncement(tx, ctx);
}
