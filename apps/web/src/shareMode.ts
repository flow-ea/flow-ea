/**
 * Set when the page is a share link (11.1). Requests then carry no sign-in, since a share-link
 * viewer has no account, and the link's token in the URL is what lets them in.
 */
export const shareMode: { token: string | null } = { token: null };

/** A share link's path: /s/<token>, optionally followed by the diagram being viewed. */
export function shareTokenFromPath(pathname: string): string | null {
  return /^\/s\/([A-Za-z0-9_-]{20,100})(\/|$)/.exec(pathname)?.[1] ?? null;
}
