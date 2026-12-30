'use client';

import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { AssertionRule } from '@/lib/assertions-engine';
import CodeEditor from '@/components/CodeEditor';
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
export const authLabel = (type: string) => AUTH.find(([t]) => t === type)?.[1] ?? type;

export function AuthEditor({ tab, update }: { tab: RequestTab; update: Update }) {
  const { auth } = tab;
  const fields = AUTH.find(([t]) => t === auth.type)?.[2] ?? [];
  const defaults = (type: string) => Object.fromEntries((AUTH.find(([t]) => t === type)?.[2] ?? []).flatMap(([name, , o]) => (o?.options ? [[name, o.options[0][0]]] : [])));
  return (
    <div className="space-y-4">
      <label className="field" style={{ maxWidth: 260 }}>Type
        <select className="form-select" value={auth.type} onChange={(e) => update({ auth: { ...defaults(e.target.value), type: e.target.value } })}>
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
  status: { label: 'Status code', operators: ['equals', 'notEquals', 'lessThan', 'greaterThan'] },
  responseTime: { label: 'Response time (ms)', operators: ['lessThan', 'greaterThan'] },
  header: { label: 'Header', operators: ['exists', 'notExists', 'equals', 'notEquals', 'contains', 'notContains'], path: 'Header name' },
  jsonpath: { label: 'JSONPath', operators: ['exists', 'notExists', 'equals', 'notEquals', 'contains', 'notContains', 'lessThan', 'greaterThan'], path: '$.data.id' },
  bodyContains: { label: 'Body text', operators: ['contains', 'notContains'] },
  regex: { label: 'Body regex', operators: ['matches', 'notEquals'] },
  jsonSchema: { label: 'JSON Schema', operators: ['matches'] },
};
const OPERATORS: Record<string, string> = { equals: 'equals', notEquals: 'does not equal', lessThan: 'is less than', greaterThan: 'is greater than', exists: 'exists', notExists: 'does not exist', contains: 'contains', notContains: 'does not contain', matches: 'matches' };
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
            <select className="form-select" aria-label="Check" value={type} onChange={(e) => set(i, { type: e.target.value, operator: CHECKS[e.target.value].operators[0], target: undefined, path: undefined, expected: '' })}>
              {Object.entries(CHECKS).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
            </select>
            {def.path && <input className="form-input font-mono" style={{ flex: '1 1 120px', width: 'auto' }} aria-label={def.label} placeholder={def.path} value={a.path ?? a.target ?? ''} onChange={(e) => set(i, { path: e.target.value, target: undefined })} />}
            <select className="form-select" aria-label="Condition" value={a.operator} onChange={(e) => set(i, { operator: e.target.value })}>
              {(def.operators.includes(a.operator) ? def.operators : [a.operator, ...def.operators]).map((o) => <option key={o} value={o}>{type === 'regex' && o === 'notEquals' ? 'does not match' : OPERATORS[o] ?? o}</option>)}
            </select>
            {type !== 'jsonSchema' && !['exists', 'notExists'].includes(a.operator) && <input className="form-input font-mono" style={{ flex: '1 1 120px', width: 'auto' }} aria-label="Expected value" placeholder="Expected" value={a.expected ?? ''} onChange={(e) => set(i, { expected: e.target.value })} />}
            <button type="button" className="icon-btn" aria-label="Remove check" onClick={() => update({ assertions: list.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
            {type === 'jsonSchema' && <div style={{ flexBasis: '100%' }}><CodeEditor value={a.expected ?? ''} onChange={(expected) => set(i, { expected })} language="json" label="JSON Schema" minHeight="120px" /></div>}
          </div>
        );
      })}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => update({ assertions: [...list, { type: 'status', operator: 'equals', expected: '200' }] })}><Plus size={13} /> Add check</button>
    </div>
  );
}
