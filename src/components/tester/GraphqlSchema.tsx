'use client';

import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';

export const INTROSPECTION = `query IntrospectionQuery { __schema { queryType { name } mutationType { name } subscriptionType { name } types { kind name description fields(includeDeprecated: true) { name description isDeprecated args { name type { ...T } } type { ...T } } inputFields { name type { ...T } } enumValues { name } } } }
fragment T on __Type { kind name ofType { kind name ofType { kind name ofType { kind name } } } }`;

const typeName = (t: any): string => (!t ? '' : t.kind === 'NON_NULL' ? `${typeName(t.ofType)}!` : t.kind === 'LIST' ? `[${typeName(t.ofType)}]` : t.name);

/** Schema browser. `load` sends the introspection query with the tab's own headers and auth. */
export default function GraphqlSchema({ load }: { load: () => Promise<any> }) {
  const [schema, setSchema] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const fetchSchema = async () => {
    setBusy(true);
    setError('');
    try {
      const body = await load();
      if (!body?.data?.__schema) throw new Error(body?.errors?.[0]?.message || body?.error || 'The server did not return a schema. Introspection may be disabled.');
      setSchema(body.data.__schema);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const f = filter.toLowerCase();
  const roots = schema ? [schema.queryType?.name, schema.mutationType?.name, schema.subscriptionType?.name].filter(Boolean) : [];
  const types = (schema?.types ?? [])
    .filter((t: any) => !t.name.startsWith('__') && t.kind !== 'SCALAR')
    .map((t: any) => ({ ...t, shown: (t.fields ?? t.inputFields ?? t.enumValues ?? []).filter((x: any) => !f || t.name.toLowerCase().includes(f) || x.name.toLowerCase().includes(f)) }))
    .filter((t: any) => !f || t.shown.length || t.name.toLowerCase().includes(f))
    .sort((a: any, b: any) => Number(roots.includes(b.name)) - Number(roots.includes(a.name)) || a.name.localeCompare(b.name));
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={fetchSchema} disabled={busy}>{busy && <RefreshCw size={13} className="animate-spin" />} {schema ? 'Reload schema' : 'Load schema'}</button>
        {schema && <input type="search" className="form-input" style={{ maxWidth: 240 }} placeholder="Filter types and fields" aria-label="Filter schema" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      </div>
      {error && <p className="notice error" style={{ marginTop: 8 }} role="alert">{error}</p>}
      {schema && (
        <div style={{ maxHeight: 300, overflow: 'auto', marginTop: 8, border: '1px solid var(--border-color)', borderRadius: 8 }}>
          {types.map((t: any) => (
            <details key={t.name} open={!!f || roots.includes(t.name)} style={{ padding: '6px 10px', fontSize: 12, borderBottom: '1px solid var(--border-color)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t.name} <span className="hint">{t.kind.toLowerCase().replace('_', ' ')}</span></summary>
              {t.shown.map((x: any) => (
                <div key={x.name} className="font-mono" title={x.description || undefined} style={{ padding: '2px 0 2px 14px', textDecoration: x.isDeprecated ? 'line-through' : undefined }}>
                  {x.name}{x.args?.length ? `(${x.args.map((a: any) => `${a.name}: ${typeName(a.type)}`).join(', ')})` : ''}{x.type ? <span className="hint">: {typeName(x.type)}</span> : null}
                </div>
              ))}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
