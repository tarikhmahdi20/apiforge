interface Cookie { name: string; value: string; domain: string; hostOnly: boolean; path: string; secure: boolean; expires: number }

const isIp = (host: string) => /^[\d.]+$|:/.test(host);
const loopback = (host: string) => /^(localhost|127(\.\d+){3}|\[::1\])$/.test(host);

/** Cookies for one run, kept in memory only. Follows RFC 6265 except for the public suffix list. */
export class CookieJar {
  private cookies = new Map<string, Cookie>();

  store(rawUrl: string, setCookie: string[], now = Date.now()) {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    for (const line of setCookie) {
      const [pair, ...attributes] = line.split(';').map((s) => s.trim());
      const eq = pair.indexOf('=');
      if (eq < 1) continue;
      const attr = new Map(attributes.map((a) => {
        const i = a.indexOf('=');
        return [(i < 0 ? a : a.slice(0, i)).toLowerCase(), i < 0 ? '' : a.slice(i + 1).trim()] as const;
      }));
      let domain = (attr.get('domain') ?? '').replace(/^\./, '').toLowerCase();
      // A server may only set cookies for itself or a parent domain, and never for a bare "com".
      if (domain && domain !== host && (!host.endsWith(`.${domain}`) || !domain.includes('.') || isIp(host))) continue;
      const hostOnly = !domain;
      domain ||= host;
      const path = attr.get('path')?.startsWith('/') ? attr.get('path')! : url.pathname.replace(/\/[^/]*$/, '') || '/';
      const maxAge = attr.has('max-age') ? Number(attr.get('max-age')) : NaN;
      const date = Date.parse(attr.get('expires') ?? '');
      const expires = !Number.isNaN(maxAge) ? now + maxAge * 1000 : Number.isNaN(date) ? Infinity : date;
      const name = pair.slice(0, eq).trim();
      const key = `${domain}|${path}|${name}`;
      if (expires <= now) this.cookies.delete(key);
      else this.cookies.set(key, { name, value: pair.slice(eq + 1).trim(), domain, hostOnly, path, secure: attr.has('secure'), expires });
    }
  }

  /** The Cookie header for a URL. Cookies the user typed keep priority over stored ones with the same name. */
  header(rawUrl: string, explicit = '', now = Date.now()): string {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    const typed = explicit.split(';').map((s) => s.trim()).filter(Boolean);
    const taken = new Set(typed.map((s) => s.split('=')[0].trim()));
    const stored = [...this.cookies.values()]
      .filter((c) => c.expires > now && !taken.has(c.name)
        && (c.hostOnly ? c.domain === host : c.domain === host || host.endsWith(`.${c.domain}`))
        && (url.pathname === c.path || url.pathname.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`))
        && (!c.secure || url.protocol === 'https:' || loopback(host)))
      .sort((a, b) => b.path.length - a.path.length)
      .map((c) => `${c.name}=${c.value}`);
    return [...typed, ...stored].join('; ');
  }
}
