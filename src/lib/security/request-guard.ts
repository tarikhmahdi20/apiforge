import { roleAllows } from './roles';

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
  search?: string;
  /** Role of the signed-in user, when users are enabled. */
  role?: string | null;
}
export interface GuardConfig {
  allowedHosts: string[];
  accessToken: string;
  /** Everybody needs a token of their own (or the shared one), also on this computer. */
  usersEnabled?: boolean;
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

/** The token in a Bearer header, or the password of a Basic header. */
export function suppliedToken(header: string | null): string {
  const [scheme, value = ''] = (header ?? '').split(/\s+/, 2);
  if (/^bearer$/i.test(scheme)) return value;
  if (!/^basic$/i.test(scheme)) return '';
  try {
    return atob(value).split(':').slice(1).join(':');
  } catch {
    return '';
  }
}

export function tokenMatches(header: string | null, expected: string): boolean {
  const supplied = suppliedToken(header);
  if (!supplied) return false;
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

  if (config.usersEnabled) {
    if (!input.role) return { ok: false, status: 401, error: 'Sign in with your APIForge token.', challenge: true };
    if (!roleAllows(input.role, input.method, input.pathname, input.search)) return { ok: false, status: 403, error: `Your role (${input.role.toLowerCase()}) does not allow this.` };
  } else if (config.allowedHosts.length > 0 && !config.accessToken) {
    return { ok: false, status: 503, error: 'APIFORGE_ACCESS_TOKEN or APIFORGE_USERS must be set when APIFORGE_ALLOWED_HOSTS is used.' };
  } else if (config.accessToken && !tokenMatches(input.authorization, config.accessToken)) {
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
