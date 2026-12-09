import { z } from 'zod';

/** The longest announcement an Administrator can write (15.10). It is read in a dialog, not a page. */
export const ANNOUNCEMENT_MAX_LENGTH = 5000;

/** The organisation's announcement, shown to everyone when they sign in while it is on (15.10). */
export const announcementInput = z.object({
  enabled: z.boolean(),
  text: z.string().max(ANNOUNCEMENT_MAX_LENGTH, `Keep it to ${ANNOUNCEMENT_MAX_LENGTH} characters`),
}).strict().refine((a) => !a.enabled || a.text.trim() !== '', { message: 'Write the announcement before turning it on', path: ['text'] });
export type AnnouncementInput = z.infer<typeof announcementInput>;
