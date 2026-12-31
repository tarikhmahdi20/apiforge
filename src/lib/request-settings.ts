/** Per-request options stored in ApiRequest.settings. Safe to import in the browser. */
export interface ExtractRule {
  /** Variable that receives the value. */
  name: string;
  from: 'jsonpath' | 'header' | 'cookie' | 'regex';
  /** JSONPath, header name, cookie name or regular expression. */
  path: string;
}
export interface RetryRule {
  /** Total tries, including the first one. */
  attempts: number;
  delayMs: number;
  /** "error": retry network errors, 429 and 5xx. "passed": repeat until every check passes. */
  until: 'error' | 'passed';
}
export interface RequestSettings {
  timeoutMs?: number;
  followRedirects?: boolean;
  extract?: ExtractRule[];
  retry?: RetryRule;
}

export const EXTRACT_SOURCES: Record<ExtractRule['from'], string> = { jsonpath: 'JSONPath', header: 'Header', cookie: 'Cookie', regex: 'Body regex' };
export const MAX_ATTEMPTS = 20;

/** Reads the stored settings, ignoring anything malformed. */
export function requestSettings(raw: unknown): RequestSettings {
  const s = (raw ?? {}) as Record<string, any>;
  const attempts = Math.min(MAX_ATTEMPTS, Math.floor(Number(s.retry?.attempts) || 1));
  const extract = (Array.isArray(s.extract) ? s.extract : [])
    .filter((e: any) => e && String(e.name ?? '').trim() && String(e.path ?? '').trim() && Object.hasOwn(EXTRACT_SOURCES, e.from))
    .map((e: any) => ({ name: String(e.name).trim(), from: e.from, path: String(e.path).trim() }));
  return {
    timeoutMs: Number(s.timeoutMs) > 0 ? Math.min(600_000, Number(s.timeoutMs)) : undefined,
    followRedirects: s.followRedirects === false ? false : undefined,
    extract: extract.length ? extract : undefined,
    retry: attempts > 1 ? { attempts, delayMs: Math.min(60_000, Math.max(0, Number(s.retry.delayMs) || 0)), until: s.retry.until === 'passed' ? 'passed' : 'error' } : undefined,
  };
}
