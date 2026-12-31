// Documentation gets shared, so credentials are taken out of it: secret variables stay as {{name}} and
// credentials typed straight into a request become <name>.
import { isSecretName, JWT } from './redaction';

interface VariableRow { key: string; value?: string | null; isSecret?: boolean; enabled?: boolean }

const isSecretRow = (v: VariableRow) => !!v.isSecret || isSecretName(v.key);
const isReference = (value: string) => value.includes('{{');

/** Splits an environment into variables that may be shown and secret rows that may not. */
export function splitVariables(rows: VariableRow[] = []) {
  const enabled = rows.filter((v) => v.enabled !== false && v.key);
  const secrets = enabled.filter((v) => isSecretRow(v) && (v.value?.length ?? 0) >= 6).map((v) => ({ key: v.key, value: String(v.value) }));
  const shown = enabled.filter((v) => !isSecretRow(v)).map((v) => [v.key, hideKnown(v.value ?? '', secrets)]);
  return { variables: Object.fromEntries(shown) as Record<string, string>, secrets };
}

function hideKnown(text: string, secrets: Array<{ key: string; value: string }>): string {
  let out = text;
  for (const s of secrets) {
    for (const form of new Set([s.value, encodeURIComponent(s.value)])) out = out.split(form).join(`{{${s.key}}}`);
  }
  return out.replace(JWT, '<token>');
}

function placeholder(name: string, value: string): string {
  if (!value || isReference(value)) return value;
  const scheme = /^(Bearer|Basic|Digest|Token)\s+/i.exec(value)?.[1];
  return scheme ? `${scheme} <token>` : `<${name}>`;
}

const hideRows = (rows: any) =>
  Array.isArray(rows) ? rows.map((r) => (r?.key && isSecretName(String(r.key)) ? { ...r, value: placeholder(String(r.key), String(r.value ?? '')) } : r)) : rows;

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const hidePairs = (text: string, pattern: RegExp) =>
  text.replace(pattern, (all, start: string, name: string, value: string) => (isSecretName(safeDecode(name)) ? `${start}${name}=${placeholder(safeDecode(name), value)}` : all));

function hideBody(body: any, bodyType?: string): any {
  if (typeof body !== 'string') return body;
  try {
    // Form fields are saved as [{ key, value }].
    const rows = JSON.parse(body);
    if (Array.isArray(rows) && rows.some((r) => r?.key && isSecretName(String(r.key)))) return JSON.stringify(hideRows(rows));
  } catch {}
  // Text based, because a body with {{variables}} need not be valid JSON.
  const out = body.replace(/("((?:[^"\\]|\\.)*)"\s*:\s*)"((?:[^"\\]|\\.)*)"/g, (all, start: string, name: string, value: string) =>
    isSecretName(name) ? `${start}"${placeholder(name, value)}"` : all
  );
  return bodyType === 'x-www-form-urlencoded' ? hidePairs(out, /(^|&)([^=&\s]+)=([^&]*)/g) : out;
}

function hideAuth(auth: any): any {
  if (!auth || typeof auth !== 'object') return auth;
  return Object.fromEntries(
    Object.entries(auth).map(([k, v]) => [
      k,
      typeof v === 'string' && (isSecretName(k) || (auth.type === 'apiKey' && k === 'value')) ? placeholder(k === 'value' ? auth.key || 'apiKey' : k, v) : v,
    ])
  );
}

/** A copy of a saved request that is safe to show in, or export as, documentation. */
export function publicRequest<T extends Record<string, any>>(req: T, secrets: Array<{ key: string; value: string }> = []): T {
  const visit = (node: any): any => {
    if (typeof node === 'string') return hideKnown(node, secrets);
    if (Array.isArray(node)) return node.map(visit);
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, visit(v)]));
    return node;
  };
  const { url, headers, queryParams, body, auth } = req;
  const clean = visit({ url, headers, queryParams, body, auth });
  return {
    ...req,
    url: typeof clean.url === 'string' ? hidePairs(clean.url, /([?&])([^=&#]+)=([^&#]*)/g) : clean.url,
    headers: hideRows(clean.headers),
    queryParams: hideRows(clean.queryParams),
    body: hideBody(clean.body, req.bodyType),
    auth: hideAuth(clean.auth),
  };
}
