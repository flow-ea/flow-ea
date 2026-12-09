import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { invalid } from '../errors.js';

/**
 * Sources are addresses Administrators choose, so the code that reaches them refuses private and
 * internal ones unless an Administrator allows it for that source (14.6). Otherwise a source could be
 * pointed at Keycloak, Postgres or a cloud metadata service. The address is checked as it resolves
 * when connecting, and redirects are refused, so a public name cannot hand over to a private one.
 */

function ipv4Private(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ipv4Private(ip);
  if (v === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return ipv4Private(mapped[1]!);
    return lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe8') || lower.startsWith('fe9')
      || lower.startsWith('fea') || lower.startsWith('feb') || lower.startsWith('ff');
  }
  return true;
}

/** Refuses an address that is not http or https, or that resolves to a private one when that is not allowed. */
export async function assertReachable(url: string, allowPrivate: boolean, resolve: (host: string) => Promise<string[]> = defaultResolve): Promise<URL> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw invalid('Enter a web address', [{ field: 'url', message: 'Enter a web address' }]);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw invalid('Use an http or https address', [{ field: 'url', message: 'Use an http or https address' }]);
  if (allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (addresses.length === 0) throw invalid(`${host} could not be found`, [{ field: 'url', message: 'This address could not be found' }]);
  if (addresses.some(isPrivateAddress)) {
    throw invalid(`${host} is a private or internal address. An Administrator can allow that for this source`, [{ field: 'url', message: 'This is a private or internal address' }]);
  }
  return u;
}

const defaultResolve = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

/** A fetch that checks every address it is asked to reach, and never follows a redirect. */
export function guardedFetch(allowPrivate: boolean, base: typeof fetch = fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    await assertReachable(url, allowPrivate);
    return base(input, { ...init, redirect: 'error' });
  }) as typeof fetch;
}
