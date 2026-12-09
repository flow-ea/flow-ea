/** A web address that is safe to follow from a link, or null. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try { return ['http:', 'https:'].includes(new URL(value).protocol) ? value : null; } catch { return null; }
}

/**
 * What a link in a table says, since a whole address is too long for a column: LeanIX for a
 * fact sheet once the organisation has applied the LeanIX template, otherwise the site's name.
 */
export function linkLabel(url: string, leanix = false): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return leanix && /(^|\.)leanix\.net$/.test(host) ? 'LeanIX' : host.replace(/^www\./, '');
  } catch {
    return url;
  }
}
