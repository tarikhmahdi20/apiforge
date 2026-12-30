/**
 * Decides whether an incoming request to APIForge itself may proceed.
 * Pure function so it can be unit-tested without a server.
 */
export interface GuardInput {
  method: string;
  pathname: string;
  host: string | null;
  origin: string | null;
  secFetchSite: string | null;
  authorization: string | null;
}
export interface GuardConfig {
  allowedHosts: string[];
  accessToken: string;
}
export type GuardResult = { ok: true } | { ok: false; status: number; error: string; challenge?: boolean };

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const hostnameOf = (host: string) => {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return '';
  }
};

function tokenMatches(header: string | null, expected: string): boolean {
  if (!header) return false;
  const [scheme, value = ''] = header.split(/\s+/, 2);
  let supplied = '';
  if (/^bearer$/i.test(scheme)) supplied = value;
  if (/^basic$/i.test(scheme)) {
    try {
      supplied = atob(value).split(':').slice(1).join(':');
    } catch {
      return false;
    }
  }
  // Constant-time comparison.
  let diff = supplied.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (supplied.charCodeAt(i) || 0);
  return diff === 0;
}

export function evaluateRequest(input: GuardInput, config: GuardConfig): GuardResult {
  const hostname = hostnameOf(input.host || '');
  const isLoopback = LOOPBACK_HOSTS.has(hostname);
  // Rejecting unknown Host headers defeats DNS rebinding against a localhost install.
  if (!isLoopback && !config.allowedHosts.includes(hostname)) {
    return { ok: false, status: 421, error: 'Host not allowed. Add it to APIFORGE_ALLOWED_HOSTS.' };
  }

  // Mock endpoints simulate third-party APIs, so they stay callable by any client.
  if (/^\/api\/mock\/./.test(input.pathname)) return { ok: true };

  if (config.allowedHosts.length > 0 && !config.accessToken) {
    return { ok: false, status: 503, error: 'APIFORGE_ACCESS_TOKEN must be set when APIFORGE_ALLOWED_HOSTS is used.' };
  }
  if (config.accessToken && !tokenMatches(input.authorization, config.accessToken)) {
    return { ok: false, status: 401, error: 'Access token required.', challenge: true };
  }

  if (input.pathname.startsWith('/api/')) {
    const crossSite = input.secFetchSite === 'cross-site' || input.secFetchSite === 'same-site';
    let foreignOrigin = false;
    if (input.origin) {
      try {
        foreignOrigin = new URL(input.origin).host.toLowerCase() !== (input.host || '').toLowerCase();
      } catch {
        foreignOrigin = true; // includes the opaque "null" origin
      }
    }
    if (crossSite || foreignOrigin) {
      return { ok: false, status: 403, error: 'Cross-origin requests to the APIForge API are blocked.' };
    }
  }
  return { ok: true };
}
