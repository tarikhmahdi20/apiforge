'use client';

import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { AssertionRule } from '@/lib/assertions-engine';
import CodeEditor from '@/components/CodeEditor';
import { EXTRACT_SOURCES, MAX_ATTEMPTS, type ExtractRule } from '@/lib/request-settings';
import type { RequestTab, Row } from './model';

type Update = (patch: Partial<RequestTab>) => void;

export function KeyValueEditor({ rows, onChange, label }: { rows: Row[]; onChange: (rows: Row[]) => void; label: string }) {
  const [bulk, setBulk] = useState<string | null>(null);
  const set = (i: number, patch: Partial<Row>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  if (bulk !== null) {
    return (
      <div>
        <textarea className="form-input font-mono" rows={10} value={bulk} onChange={(e) => setBulk(e.target.value)} aria-label={`${label}s, one per line`} placeholder={'name: value\n# disabled: value'} />
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => {
            onChange(bulk.split('\n').flatMap((line) => {
              const off = /^\s*#/.test(line);
              const text = line.replace(/^\s*#\s*/, '');
              const at = text.indexOf(':');
              const key = (at < 0 ? text : text.slice(0, at)).trim();
              return key ? [{ key, value: at < 0 ? '' : text.slice(at + 1).trim(), enabled: !off }] : [];
            }));
            setBulk(null);
          }}>Apply</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBulk(null)}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      {rows.map((row, i) => (
        <div key={i} className="kv-row">
          <input type="checkbox" checked={row.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} aria-label={`Send ${row.key || label}`} />
          <input className="form-input font-mono" placeholder="Name" value={row.key} onChange={(e) => set(i, { key: e.target.value })} aria-label={`${label} name`} />
          <input className="form-input font-mono" placeholder="Value" value={row.value} onChange={(e) => set(i, { value: e.target.value })} aria-label={`${label} value`} />
          <button type="button" className="icon-btn" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove ${row.key || label}`}><Trash2 size={13} /></button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onChange([...rows, { key: '', value: '', enabled: true }])}><Plus size={13} /> Add {label.toLowerCase()}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBulk(rows.map((r) => `${r.enabled ? '' : '# '}${r.key}: ${r.value}`).join('\n'))}>Bulk edit</button>
      </div>
    </div>
  );
}

type FieldDef = [name: string, label: string, opts?: { secret?: boolean; options?: Array<[string, string]>; placeholder?: string; when?: (a: any) => boolean }];
const AUTH: Array<[type: string, label: string, fields: FieldDef[]]> = [
  ['none', 'No authentication', []],
  ['bearer', 'Bearer token', [['token', 'Token', { secret: true, placeholder: '{{token}}' }]]],
  ['basic', 'Basic', [['username', 'Username'], ['password', 'Password', { secret: true }]]],
  ['apiKey', 'API key', [['key', 'Name', { placeholder: 'X-API-Key' }], ['value', 'Value', { secret: true }], ['in', 'Send in', { options: [['header', 'Header'], ['query', 'Query string']] }]]],
  ['oauth2', 'OAuth 2.0', [
    ['grantType', 'Grant type', { options: [['client_credentials', 'Client credentials'], ['password', 'Password'], ['refresh_token', 'Refresh token']] }], ['tokenUrl', 'Token URL', { placeholder: 'https://auth.example.com/oauth/token' }],
    ['clientId', 'Client ID'], ['clientSecret', 'Client secret', { secret: true }], ['scope', 'Scope'], ['audience', 'Audience'],
    ['username', 'Username', { when: (a) => a.grantType === 'password' }], ['password', 'Password', { secret: true, when: (a) => a.grantType === 'password' }], ['refreshToken', 'Refresh token', { secret: true, when: (a) => a.grantType === 'refresh_token' }],
    ['clientAuth', 'Send client credentials', { options: [['header', 'As a Basic header'], ['body', 'In the body']] }]]],
  ['jwt', 'JWT', [['algorithm', 'Algorithm', { options: ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'ES256'].map((a) => [a, a]) }], ['secret', 'Secret or private key (PEM)', { secret: true }], ['payload', 'Claims (JSON)', { placeholder: '{"sub": "123"}' }], ['expiresIn', 'Expires in (seconds)', { placeholder: '300' }]]],
  ['digest', 'Digest', [['username', 'Username'], ['password', 'Password', { secret: true }]]],
  ['awsv4', 'AWS Signature v4', [['accessKey', 'Access key ID'], ['secretKey', 'Secret access key', { secret: true }], ['sessionToken', 'Session token', { secret: true }], ['region', 'Region', { placeholder: 'us-east-1' }], ['service', 'Service', { placeholder: 'execute-api' }]]],
  ['oauth1', 'OAuth 1.0a', [['consumerKey', 'Consumer key'], ['consumerSecret', 'Consumer secret', { secret: true }], ['accessToken', 'Access token'], ['tokenSecret', 'Token secret', { secret: true }], ['signatureMethod', 'Signature method', { options: [['HMAC-SHA1', 'HMAC-SHA1'], ['HMAC-SHA256', 'HMAC-SHA256']] }]]],
];
export const authLabel = (type: string) => (type === 'inherit' ? 'Inherited' : null) ?? AUTH.find(([t]) => t === type)?.[1] ?? type;

/** `inherit` is the label of the option that takes over the auth of the level above; without it the option is not offered. */
export function AuthEditor({ tab, update, inherit }: { tab: Pick<RequestTab, 'auth' | 'secretsRemoved'>; update: Update; inherit?: string }) {
  const { auth } = tab;
  const fields = AUTH.find(([t]) => t === auth.type)?.[2] ?? [];
  const defaults = (type: string) => Object.fromEntries((AUTH.find(([t]) => t === type)?.[2] ?? []).flatMap(([name, , o]) => (o?.options ? [[name, o.options[0][0]]] : [])));
  return (
    <div className="space-y-4">
      <label className="field" style={{ maxWidth: 260 }}>Type
        <select className="form-select" value={auth.type} onChange={(e) => update({ auth: { ...defaults(e.target.value), type: e.target.value } })}>
          {inherit && <option value="inherit">{inherit}</option>}
          {AUTH.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select>
      </label>
      {tab.secretsRemoved && <p className="notice">Credentials typed here are not kept in the browser after a reload. Enter them again, or use a {'{{variable}}'} from an environment.</p>}
      <div className="field-grid">
        {fields.filter(([, , o]) => !o?.when || o.when(auth)).map(([name, label, o]) => (
          <label key={name} className="field">{label}
            {o?.options ? (
              <select className="form-select" value={auth[name] ?? o.options[0][0]} onChange={(e) => update({ auth: { ...auth, [name]: e.target.value } })}>
                {o.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            ) : name === 'payload' || (auth.type === 'jwt' && name === 'secret') ? (
              <textarea className="form-input font-mono" rows={3} value={auth[name] ?? ''} placeholder={o?.placeholder} onChange={(e) => update({ auth: { ...auth, [name]: e.target.value } })} />
            ) : (
              <input className="form-input font-mono" type={o?.secret && !/^\{\{/.test(auth[name] || '') ? 'password' : 'text'} autoComplete="off" value={auth[name] ?? ''} placeholder={o?.placeholder} onChange={(e) => update({ auth: { ...auth, [name]: e.target.value } })} />
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

const BODY_TYPES = [['none', 'None'], ['json', 'JSON'], ['graphql', 'GraphQL'], ['xml', 'XML'], ['form-data', 'Form data'], ['x-www-form-urlencoded', 'URL-encoded'], ['raw', 'Raw text'], ['binary', 'File']] as const;
const MAX_FILE = 10 * 1024 * 1024;

const readFile = (file: File) => new Promise<{ data: string; fileName: string; contentType: string }>((resolve, reject) => {
  if (file.size > MAX_FILE) return reject(new Error('Files are limited to 10 MB.'));
  const reader = new FileReader();
  reader.onload = () => resolve({ data: String(reader.result).split(',')[1] ?? '', fileName: file.name, contentType: file.type || 'application/octet-stream' });
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});
const parse = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export function BodyEditor({ tab, update, variables, onError }: { tab: RequestTab; update: Update; variables: Record<string, string>; onError: (message: string) => void }) {
  const { bodyType, body } = tab;
  const changeType = (next: string) => {
    const structured = (t: string) => ['form-data', 'x-www-form-urlencoded', 'binary', 'graphql'].includes(t);
    // Text bodies carry over; field lists and files do not make sense as text.
    update({ bodyType: next, body: structured(bodyType) || structured(next) ? (next === 'graphql' ? JSON.stringify({ query: '', variables: {} }) : next === 'form-data' || next === 'x-www-form-urlencoded' ? '[]' : '') : body });
  };
  const attach = async (file: File | undefined, apply: (f: Awaited<ReturnType<typeof readFile>>) => void) => {
    if (!file) return;
    try {
      apply(await readFile(file));
    } catch (err: any) {
      onError(err.message);
    }
  };

  let fields: any[] = [];
  if (bodyType === 'form-data' || bodyType === 'x-www-form-urlencoded') {
    const parsed = parse(body);
    fields = Array.isArray(parsed) ? parsed : [...new URLSearchParams(body)].map(([key, value]) => ({ key, value, type: 'text', enabled: true }));
  }
  const setFields = (next: any[]) => update({ body: JSON.stringify(next) });
  const setField = (i: number, patch: object) => setFields(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const gql = bodyType === 'graphql' ? parse(body) ?? { query: body } : null;
  const gqlVars = gql ? (typeof gql.variables === 'string' ? gql.variables : JSON.stringify(gql.variables ?? {}, null, 2)) : '';
  const file = bodyType === 'binary' ? parse(body) : null;

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Body type" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {BODY_TYPES.map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={bodyType === id} className={`btn btn-sm ${bodyType === id ? 'btn-primary' : 'btn-secondary'}`} onClick={() => bodyType !== id && changeType(id)}>{label}</button>
        ))}
      </div>
      {['GET', 'HEAD'].includes(tab.method) && bodyType !== 'none' && <p className="notice">A body is not sent with {tab.method} requests.</p>}
      {['json', 'xml', 'raw'].includes(bodyType) && <CodeEditor value={body} onChange={(v) => update({ body: v })} language={bodyType === 'json' ? 'json' : 'text'} label={bodyType.toUpperCase()} variables={variables} minHeight="260px" />}
      {bodyType === 'graphql' && (
        <>
          <CodeEditor value={gql.query ?? ''} onChange={(query) => update({ body: JSON.stringify({ ...gql, query }) })} language="text" label="Query" variables={variables} minHeight="200px" />
          <CodeEditor value={gqlVars} onChange={(v) => update({ body: JSON.stringify({ ...gql, variables: parse(v) ?? v }) })} language="json" label="Variables" variables={variables} minHeight="90px" />
        </>
      )}
      {(bodyType === 'form-data' || bodyType === 'x-www-form-urlencoded') && (
        <div>
          {fields.map((f, i) => (
            <div key={i} className="kv-row">
              <input type="checkbox" checked={f.enabled !== false} onChange={(e) => setField(i, { enabled: e.target.checked })} aria-label={`Send ${f.key || 'field'}`} />
              <input className="form-input font-mono" placeholder="Name" aria-label="Field name" value={f.key} onChange={(e) => setField(i, { key: e.target.value })} />
              <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
                {bodyType === 'form-data' && (
                  <select className="form-select" aria-label="Field type" style={{ padding: '4px 6px' }} value={f.type || 'text'} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { key: x.key, enabled: x.enabled, type: e.target.value } : x)))}>
                    <option value="text">Text</option>
                    <option value="file">File</option>
                  </select>
                )}
                {f.type === 'file' ? (
                  <label className="btn btn-secondary btn-sm" style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                    {f.data ? f.fileName : `Choose file${f.fileName ? ` (${f.fileName})` : ''}`}
                    <input type="file" className="sr-only" onChange={(e) => attach(e.target.files?.[0], (x) => setField(i, x))} />
                  </label>
                ) : <input className="form-input font-mono" placeholder="Value" aria-label="Field value" value={f.value ?? ''} onChange={(e) => setField(i, { value: e.target.value })} />}
              </div>
              <button type="button" className="icon-btn" aria-label={`Remove ${f.key || 'field'}`} onClick={() => setFields(fields.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
            </div>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFields([...fields, { key: '', value: '', type: 'text', enabled: true }])}><Plus size={13} /> Add field</button>
        </div>
      )}
      {bodyType === 'binary' && (
        <label className="btn btn-secondary">
          {file?.fileName ? `${file.fileName} (choose another)` : 'Choose file'}
          <input type="file" className="sr-only" onChange={(e) => attach(e.target.files?.[0], (x) => update({ body: JSON.stringify(x) }))} />
        </label>
      )}
    </div>
  );
}

const CHECKS: Record<string, { label: string; operators: string[]; path?: string }> = {
  status: { label: 'Status code', operators: ['equals', 'notEquals', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual'] },
  responseTime: { label: 'Response time (ms)', operators: ['lessThan', 'greaterThan'] },
  header: { label: 'Header', operators: ['exists', 'notExists', 'equals', 'notEquals', 'contains', 'notContains'], path: 'Header name' },
  jsonpath: { label: 'JSONPath', operators: ['exists', 'notExists', 'equals', 'notEquals', 'contains', 'notContains', 'matches', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'hasType', 'countEquals', 'countAtLeast', 'countAtMost'], path: '$.data.id' },
  bodyContains: { label: 'Body text', operators: ['contains', 'notContains'] },
  regex: { label: 'Body regex', operators: ['matches', 'notEquals'] },
  jsonSchema: { label: 'JSON Schema', operators: ['matches'] },
};
const OPERATORS: Record<string, string> = { equals: 'equals', notEquals: 'does not equal', lessThan: 'is less than', greaterThan: 'is greater than', exists: 'exists', notExists: 'does not exist', contains: 'contains', notContains: 'does not contain', matches: 'matches', lessOrEqual: 'is at most', greaterOrEqual: 'is at least', hasType: 'has type', countEquals: 'has exactly this many matches', countAtLeast: 'has at least this many matches', countAtMost: 'has at most this many matches' };
const VALUE_TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'];
const MATCHES = { first: 'First match', every: 'Every match', any: 'Any match' };
const checkKey = (type: string) => Object.keys(CHECKS).find((k) => k.toLowerCase() === String(type).toLowerCase()) ?? 'status';

export function AssertionsEditor({ tab, update }: { tab: RequestTab; update: Update }) {
  const list = tab.assertions;
  const set = (i: number, patch: Partial<AssertionRule>) => update({ assertions: list.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  return (
    <div>
      {list.map((a, i) => {
        const type = checkKey(a.type);
        const def = CHECKS[type];
        return (
          <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10, alignItems: 'center' }}>
            <select className="form-select" aria-label="Check" value={type} onChange={(e) => set(i, { type: e.target.value, operator: CHECKS[e.target.value].operators[0], target: undefined, path: undefined, expected: '', match: undefined })}>
              {Object.entries(CHECKS).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
            </select>
            {def.path && <input className="form-input font-mono" style={{ flex: '1 1 120px', width: 'auto' }} aria-label={def.label} placeholder={def.path} value={a.path ?? a.target ?? ''} onChange={(e) => set(i, { path: e.target.value, target: undefined })} />}
            <select className="form-select" aria-label="Condition" value={a.operator} onChange={(e) => set(i, { operator: e.target.value })}>
              {(def.operators.includes(a.operator) ? def.operators : [a.operator, ...def.operators]).map((o) => <option key={o} value={o}>{type === 'regex' && o === 'notEquals' ? 'does not match' : OPERATORS[o] ?? o}</option>)}
            </select>
            {a.operator === 'hasType' && <select className="form-select" aria-label="Expected value" value={a.expected || ''} onChange={(e) => set(i, { expected: e.target.value })}>{!VALUE_TYPES.includes(a.expected ?? '') && <option value="">Choose a type</option>}{VALUE_TYPES.map((t) => <option key={t}>{t}</option>)}</select>}
            {type === 'jsonpath' && !['exists', 'notExists'].includes(a.operator) && !a.operator.startsWith('count') && /\*|\.\.|\?|:/.test(a.path ?? a.target ?? '') && <select className="form-select" aria-label="Which matches" value={a.match ?? 'first'} onChange={(e) => set(i, { match: e.target.value as AssertionRule['match'] })}>{Object.entries(MATCHES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
            {type !== 'jsonSchema' && !['exists', 'notExists', 'hasType'].includes(a.operator) && <input className="form-input font-mono" style={{ flex: '1 1 120px', width: 'auto' }} aria-label="Expected value" placeholder="Expected" value={a.expected ?? ''} onChange={(e) => set(i, { expected: e.target.value })} />}
            <button type="button" className="icon-btn" aria-label="Remove check" onClick={() => update({ assertions: list.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
            {type === 'jsonSchema' && <div style={{ flexBasis: '100%' }}><CodeEditor value={a.expected ?? ''} onChange={(expected) => set(i, { expected })} language="json" label="JSON Schema" minHeight="120px" /></div>}
          </div>
        );
      })}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => update({ assertions: [...list, { type: 'status', operator: 'equals', expected: '200' }] })}><Plus size={13} /> Add check</button>
    </div>
  );
}

const PATH_HINT: Record<ExtractRule['from'], string> = { jsonpath: '$.data.token', header: 'X-Request-Id', cookie: 'session', regex: 'id=(\\d+)' };

export function ExtractEditor({ tab, update }: { tab: RequestTab; update: Update }) {
  const list = tab.settings.extract ?? [];
  const save = (extract: ExtractRule[]) => update({ settings: { ...tab.settings, extract } });
  const set = (i: number, patch: Partial<ExtractRule>) => save(list.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <div>
      {list.map((e, i) => (
        <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8, alignItems: 'center' }}>
          <input className="form-input font-mono" style={{ flex: '1 1 110px', width: 'auto' }} aria-label="Variable name" placeholder="Variable" value={e.name} onChange={(x) => set(i, { name: x.target.value })} />
          <select className="form-select" aria-label="Take the value from" value={e.from} onChange={(x) => set(i, { from: x.target.value as ExtractRule['from'] })}>{Object.entries(EXTRACT_SOURCES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <input className="form-input font-mono" style={{ flex: '2 1 140px', width: 'auto' }} aria-label={EXTRACT_SOURCES[e.from]} placeholder={PATH_HINT[e.from]} value={e.path} onChange={(x) => set(i, { path: x.target.value })} />
          <button type="button" className="icon-btn" aria-label={`Remove ${e.name || 'variable'}`} onClick={() => save(list.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
        </div>
      ))}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => save([...list, { name: '', from: 'jsonpath', path: '' }])}><Plus size={13} /> Add variable</button>
    </div>
  );
}

export function SettingsEditor({ tab, update, defaultTimeoutMs }: { tab: RequestTab; update: Update; defaultTimeoutMs: number }) {
  const { settings } = tab;
  const set = (patch: Partial<RequestTab['settings']>) => update({ settings: { ...settings, ...patch } });
  const retry = settings.retry;
  return (
    <div className="space-y-4">
      <label className="field" style={{ maxWidth: 260 }}>Timeout in ms
        <input type="number" min={1} max={600000} className="form-input" placeholder={`Default (${defaultTimeoutMs})`} value={settings.timeoutMs ?? ''} onChange={(e) => set({ timeoutMs: Number(e.target.value) || undefined })} />
      </label>
      <label style={{ display: 'flex', gap: 8, fontSize: 12.5 }}><input type="checkbox" checked={settings.followRedirects !== false} onChange={(e) => set({ followRedirects: e.target.checked })} /> Follow redirects</label>
      <label style={{ display: 'flex', gap: 8, fontSize: 12.5 }}><input type="checkbox" checked={!!retry} onChange={(e) => set({ retry: e.target.checked ? { attempts: 3, delayMs: 1000, until: 'error' } : undefined })} /> Try again when it does not succeed</label>
      {retry && (
        <div className="field-grid">
          <label className="field">Try again
            <select className="form-select" value={retry.until} onChange={(e) => set({ retry: { ...retry, until: e.target.value as 'error' | 'passed' } })}>
              <option value="error">After network errors, 429 and 5xx</option>
              <option value="passed">Until all checks pass</option>
            </select>
          </label>
          <label className="field">Attempts in total<input type="number" min={2} max={MAX_ATTEMPTS} className="form-input" value={retry.attempts} onChange={(e) => set({ retry: { ...retry, attempts: Number(e.target.value) } })} /></label>
          <label className="field">Wait between attempts (ms)<input type="number" min={0} max={60000} className="form-input" value={retry.delayMs} onChange={(e) => set({ retry: { ...retry, delayMs: Number(e.target.value) } })} /></label>
        </div>
      )}
      {retry && !['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].includes(tab.method) && <p className="notice">Repeating a {tab.method} request can create the same thing twice.</p>}
      <p className="hint">Certificate checks are controlled for all requests on the Settings page.</p>
    </div>
  );
}
