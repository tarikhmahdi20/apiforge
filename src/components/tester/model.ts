import type { AssertionRule } from '@/lib/assertions-engine';
import { parseCurlCommand } from '@/lib/curl-parser';
import type { RequestSettings } from '@/lib/request-settings';

export interface Row { key: string; value: string; enabled: boolean }
export interface RequestTab {
  tabId: string;
  endpointId?: string;
  collectionId?: string;
  folderId?: string | null;
  name: string;
  method: string;
  url: string;
  headers: Row[];
  queryParams: Row[];
  bodyType: string;
  body: string;
  auth: Record<string, any> & { type: string };
  preScript: string;
  postScript: string;
  assertions: AssertionRule[];
  settings: RequestSettings;
  /** Credentials were left out of browser storage and need re-entering or reloading. */
  secretsRemoved?: boolean;
}

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const STORAGE_KEY = 'apiforge-tester-tabs-v2';

export const newTab = (over: Partial<RequestTab> = {}): RequestTab => ({
  tabId: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  name: 'Untitled request', method: 'GET', url: '', headers: [], queryParams: [], bodyType: 'none', body: '', auth: { type: 'none' }, preScript: '', postScript: '', assertions: [], settings: {}, ...over,
});

export const sampleTab = () => newTab({ name: 'Get sample user', url: 'https://jsonplaceholder.typicode.com/users/1', headers: [{ key: 'Accept', value: 'application/json', enabled: true }], assertions: [{ type: 'status', operator: 'equals', expected: '200' }] });

const rows = (value: any): Row[] => (Array.isArray(value) ? value.map((r) => ({ key: r?.key || '', value: String(r?.value ?? ''), enabled: r?.enabled !== false })) : []);

export const fromSaved = (r: any, over: Partial<RequestTab> = {}): RequestTab => newTab({
  name: r.name || 'Untitled request', method: String(r.method || 'GET').toUpperCase(), url: r.url || '', headers: rows(r.headers), queryParams: rows(r.queryParams), bodyType: r.bodyType || 'none',
  body: typeof r.body === 'string' ? r.body : r.body == null ? '' : JSON.stringify(r.body, null, 2), auth: r.auth?.type ? r.auth : { type: 'none' }, preScript: r.preScript || '', postScript: r.postScript || '',
  assertions: Array.isArray(r.assertions) ? r.assertions : [], settings: r.settings && typeof r.settings === 'object' ? r.settings : {}, ...over,
});

export const fromCurl = (curl: string): Partial<RequestTab> | null => {
  const p = parseCurlCommand(curl);
  return p.url ? { method: p.method, url: p.url, headers: rows(p.headers), queryParams: rows(p.queryParams), bodyType: p.bodyType, body: p.body, auth: p.auth?.type ? p.auth : { type: 'none' } } : null;
};

/** Fields stored with a request, without the tab's own bookkeeping. */
export const requestFields = ({ name, method, url, headers, queryParams, bodyType, body, auth, preScript, postScript, assertions, settings }: RequestTab) => ({ name, method, url, headers, queryParams, bodyType, body, auth, preScript, postScript, assertions, settings });

const SECRET_AUTH = /token|password|secret|value|accessKey/i;
const SECRET_ROW = /^(authorization|cookie|proxy-authorization)$|token|secret|password|api-?key/i;
const isTemplate = (v: unknown) => typeof v !== 'string' || v === '' || /^\{\{[^}]+\}\}$/.test(v.replace(/^(Bearer|Basic)\s+/i, ''));

/** Literal credentials are never written to browser storage; {{variables}} are kept. */
export function stripSecrets(tab: RequestTab): RequestTab {
  let removed = tab.secretsRemoved ?? false;
  const auth = Object.fromEntries(Object.entries(tab.auth).map(([k, v]) => {
    if (k === 'tokenUrl' || !SECRET_AUTH.test(k) || isTemplate(v)) return [k, v];
    removed = true;
    return [k, ''];
  })) as RequestTab['auth'];
  const clean = (list: Row[]) => list.map((r) => {
    if (!SECRET_ROW.test(r.key) || isTemplate(r.value)) return r;
    removed = true;
    return { ...r, value: '' };
  });
  // Attached files can exceed the storage quota.
  const body = tab.body.length > 200_000 ? '' : tab.body;
  return { ...tab, auth, headers: clean(tab.headers), queryParams: clean(tab.queryParams), body, secretsRemoved: removed || body !== tab.body };
}

export function loadTabs(): RequestTab[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) return saved.filter((t) => t?.tabId).map((t) => fromSaved(t, { tabId: t.tabId, endpointId: t.endpointId, collectionId: t.collectionId, folderId: t.folderId, secretsRemoved: t.secretsRemoved }));
  } catch {}
  return [];
}
export function storeTabs(tabs: RequestTab[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs.map(stripSecrets)));
  } catch {
    // Storage is full or disabled; tabs still work until the page is closed.
  }
}
