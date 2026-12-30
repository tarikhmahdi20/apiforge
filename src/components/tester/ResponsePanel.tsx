'use client';

import React, { useMemo, useState } from 'react';
import { JSONPath } from 'jsonpath-plus';
import { CheckCircle2, Copy, Download, XCircle } from 'lucide-react';
import { inferJsonSchema } from '@/lib/testing/json-schema';
import { download, formatBytes } from '@/lib/client-api';
import CodeView from '@/components/CodeView';
import JsonDiffViewer from '@/components/JsonDiffViewer';
import Tabs from '@/components/Tabs';
import AiPanel from './AiPanel';
import type { RequestTab } from './model';
import { makeSnippet, SNIPPET_LANGS, type SnippetLang } from './snippets';

const statusColor = (r: any) => (r.error || r.statusCode >= 500 ? 'var(--danger)' : r.statusCode >= 400 ? 'var(--warning)' : 'var(--success)');
const TIMING = [['dns', 'DNS lookup'], ['tcp', 'TCP connect'], ['tls', 'TLS handshake'], ['ttfb', 'Waiting for first byte'], ['download', 'Download']] as const;

export default function ResponsePanel({ tab, response, previous, loading, onApply, onCopied }: {
  tab: RequestTab; response: any; previous: any; loading: boolean; onApply: (patch: Partial<RequestTab>, message: string) => void; onCopied: (what: string) => void;
}) {
  const [view, setView] = useState('pretty');
  const [path, setPath] = useState('');
  const [lang, setLang] = useState<SnippetLang>('curl');
  const type = String(response?.headers?.['content-type'] || '');
  const text: string = response?.responseText ?? '';
  const isJson = response?.body !== null && typeof response?.body === 'object' && !response?.error;

  const pretty = useMemo(() => {
    if (!isJson) return text;
    // Reformatting through JSON.parse would round integers above 2^53.
    return /\d{16,}/.test(text) ? indentJson(text) : JSON.stringify(response.body, null, 2);
  }, [isJson, text, response]);
  const filtered = useMemo(() => {
    if (!path.trim() || !isJson) return null;
    try {
      const found = JSONPath({ path: path.trim(), json: response.body, eval: 'safe' });
      return { text: JSON.stringify(found, null, 2), count: found.length };
    } catch (err: any) {
      return { text: '', count: 0, error: err.message };
    }
  }, [path, isJson, response]);

  const assertions: any[] = response?.assertions ?? [];
  const failed = assertions.filter((a) => !a.passed).length;
  const snippet = useMemo(() => makeSnippet(tab, lang), [tab, lang]);
  const headerRows = Object.entries<string>(response?.headers ?? {});
  const tabs = [
    { id: 'pretty', label: 'Pretty' }, { id: 'raw', label: 'Raw' }, { id: 'preview', label: 'Preview' },
    { id: 'headers', label: 'Headers', count: headerRows.length }, { id: 'cookies', label: 'Cookies', count: response?.cookies?.length },
    { id: 'tests', label: 'Tests', count: assertions.length ? `${assertions.length - failed}/${assertions.length}` : undefined }, { id: 'console', label: 'Console', count: response?.logs?.length },
    { id: 'timeline', label: 'Timeline' }, { id: 'diff', label: 'Compare' }, { id: 'code', label: 'Code' }, { id: 'ai', label: 'AI' },
  ];
  const copy = async (value: string, what: string) => {
    await navigator.clipboard.writeText(value);
    onCopied(what);
  };
  const save = () => {
    const bytes = response.responseBase64 ? Uint8Array.from(atob(response.responseBase64), (c) => c.charCodeAt(0)) : text;
    const ext = isJson ? 'json' : /html/.test(type) ? 'html' : /xml/.test(type) ? 'xml' : /pdf/.test(type) ? 'pdf' : /image\/(\w+)/.exec(type)?.[1] ?? 'txt';
    download(`response.${ext}`, bytes, type || 'text/plain');
  };

  const independent = ['code', 'ai'].includes(view);
  return (
    <section className="glass-card" style={{ padding: 14 }} aria-label="Response" aria-busy={loading}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', minHeight: 30, marginBottom: 4, fontSize: 12 }} aria-live="polite">
        {!response ? <span className="hint">{loading ? 'Sending request' : 'Response'}</span> : (
          <>
            <strong style={{ color: statusColor(response), fontSize: 14 }}>{response.statusCode || 'Failed'} {response.statusText !== String(response.statusCode) ? response.statusText : ''}</strong>
            <span>{response.responseTime} ms</span>
            <span>{formatBytes(response.responseSize)}</span>
            {response.httpVersion && <span className="hint">HTTP/{response.httpVersion}</span>}
            <span style={{ marginLeft: 'auto', display: 'flex' }}>
              <button type="button" className="icon-btn" aria-label="Copy body" onClick={() => copy(view === 'pretty' ? pretty : text, 'Body')}><Copy size={14} /></button>
              <button type="button" className="icon-btn" aria-label="Download body" onClick={save} disabled={!text && !response.responseBase64}><Download size={14} /></button>
            </span>
          </>
        )}
      </div>
      <Tabs items={tabs} active={view} onChange={setView} label="Response views" />
      <div role="tabpanel" style={{ paddingTop: 12, minHeight: 320 }}>
        {!response && !independent && <p className="hint" style={{ textAlign: 'center', paddingTop: 90 }}>{loading ? 'Waiting for the server' : 'Enter a URL and choose Send. The response appears here.'}</p>}
        {response?.error && !independent && <p className="notice error" role="alert" style={{ marginBottom: 12 }}>{response.error}</p>}
        {response?.redirects?.length > 0 && ['pretty', 'raw'].includes(view) && <p className="hint" style={{ marginBottom: 8, overflowWrap: 'anywhere' }}>Followed {response.redirects.length} redirect(s) to {response.finalUrl}</p>}

        {response && view === 'pretty' && !response.error && (
          <>
            {isJson && <input className="form-input font-mono" style={{ marginBottom: 8 }} aria-label="JSONPath filter" placeholder="Filter with JSONPath, for example $.items[*].id" value={path} onChange={(e) => setPath(e.target.value)} />}
            {filtered && <p className="hint" style={{ marginBottom: 6 }}>{filtered.error ? `Invalid JSONPath: ${filtered.error}` : `${filtered.count} match(es)`}</p>}
            {response.responseBase64 !== null && !text ? <p className="hint">Binary content ({type || 'unknown type'}). Use Preview or Download.</p> : text ? <CodeView text={filtered && !filtered.error ? filtered.text : pretty} json={isJson} /> : <p className="hint">The response has no body.</p>}
          </>
        )}
        {response && view === 'raw' && !response.error && (text ? <CodeView text={text} /> : <p className="hint">{response.responseBase64 ? 'Binary content cannot be shown as text.' : 'The response has no body.'}</p>)}
        {response && view === 'preview' && !response.error && (
          /^image\//.test(type) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="Response preview" style={{ maxWidth: '100%' }} src={response.responseBase64 ? `data:${type};base64,${response.responseBase64}` : `data:${type.split(';')[0]};utf8,${encodeURIComponent(text)}`} />
          ) : /html/.test(type) ? (
            // An empty sandbox blocks scripts, forms and same-origin access in the previewed page.
            <><iframe title="Response preview" sandbox="" srcDoc={text} style={{ width: '100%', height: 440, border: '1px solid var(--border-color)', borderRadius: 8, background: '#fff' }} /><p className="hint">Scripts and external files are blocked in this preview.</p></>
          ) : <p className="hint">Preview is available for HTML and images.</p>
        )}
        {response && view === 'headers' && (
          <>
            <Pairs rows={headerRows} empty="No response headers." />
            <h4 style={{ fontSize: 12, margin: '16px 0 6px' }}>Sent request headers</h4>
            <Pairs rows={Object.entries<string>(response.requestHeaders ?? {})} empty="None." />
          </>
        )}
        {response && view === 'cookies' && (response.cookies?.length ? (
          <div className="table-wrapper"><table className="custom-table"><thead><tr><th>Name</th><th>Value</th><th>Attributes</th></tr></thead><tbody>
            {response.cookies.map((c: any, i: number) => <tr key={i}><td className="font-mono">{c.name}</td><td className="font-mono" style={{ overflowWrap: 'anywhere' }}>{c.value}</td><td>{Object.entries(c.attributes).map(([k, v]) => (v === 'true' ? k : `${k}=${v}`)).join('; ') || 'none'}</td></tr>)}
          </tbody></table></div>
        ) : <p className="hint">The server set no cookies.</p>)}
        {response && view === 'tests' && (
          <>
            {assertions.length === 0 && <p className="hint">This request has no checks. Add them under Tests.</p>}
            {assertions.map((a, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--border-color)', fontSize: 12.5, overflowWrap: 'anywhere' }}>
                {a.passed ? <CheckCircle2 size={15} color="var(--success)" style={{ flexShrink: 0 }} /> : <XCircle size={15} color="var(--danger)" style={{ flexShrink: 0 }} />}<span>{a.message}</span>
              </div>
            ))}
            {isJson && <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={() => onApply({ assertions: [...tab.assertions, { type: 'jsonSchema', operator: 'matches', expected: JSON.stringify(inferJsonSchema(response.body), null, 2) }] }, 'JSON Schema check added')}>Add JSON Schema check from this response</button>}
          </>
        )}
        {response && view === 'console' && (
          <>
            {response.logs?.length ? <CodeView text={response.logs.join('\n')} /> : <p className="hint">Scripts wrote nothing to the console.</p>}
            {Object.keys(response.capturedVariables ?? {}).length > 0 && <><h4 style={{ fontSize: 12, margin: '16px 0 6px' }}>Captured variables</h4><Pairs rows={Object.entries<any>(response.capturedVariables).map(([k, v]) => [k, v.value])} empty="" /></>}
          </>
        )}
        {response && view === 'timeline' && (response.timings ? (
          <div>
            {TIMING.map(([key, label], i) => {
              const before = TIMING.slice(0, i).reduce((sum, [k]) => sum + response.timings[k], 0);
              const total = response.timings.total || 1;
              return (
                <div key={key} style={{ display: 'grid', gridTemplateColumns: '150px minmax(0,1fr) 70px', gap: 10, alignItems: 'center', fontSize: 12, padding: '5px 0' }}>
                  <span>{label}</span>
                  <span style={{ height: 8, position: 'relative' }}><span style={{ position: 'absolute', left: `${Math.min(99, (before / total) * 100)}%`, width: `max(2px, ${(response.timings[key] / total) * 100}%)`, maxWidth: '100%', height: 8, borderRadius: 4, background: 'var(--primary)' }} /></span>
                  <span style={{ textAlign: 'right' }}>{response.timings[key]} ms</span>
                </div>
              );
            })}
            <p className="hint" style={{ marginTop: 10 }}>Total {response.timings.total} ms. Server address {response.remoteAddress || 'unknown'}.</p>
          </div>
        ) : <p className="hint">No timing data: the request did not complete.</p>)}
        {response && view === 'diff' && (previous ? <JsonDiffViewer baseline={previous.body} target={response.body} baselineTitle={`Previous (${previous.statusCode})`} targetTitle={`Latest (${response.statusCode})`} /> : <p className="hint">Send this request again to compare the new response with this one.</p>)}
        {view === 'code' && (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <select className="form-select" aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value as SnippetLang)}>{SNIPPET_LANGS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => copy(snippet.code, 'Snippet')}><Copy size={13} /> Copy</button>
            </div>
            {snippet.note && <p className="hint" style={{ marginBottom: 8 }}>{snippet.note}</p>}
            <CodeView text={snippet.code} />
          </>
        )}
        {view === 'ai' && <AiPanel key={tab.tabId} tab={tab} response={response} onApply={onApply} />}
      </div>
    </section>
  );
}

function Pairs({ rows, empty }: { rows: Array<[string, string]>; empty: string }) {
  if (!rows.length) return <p className="hint">{empty}</p>;
  return (
    <div className="table-wrapper"><table className="custom-table"><tbody>
      {rows.map(([k, v]) => <tr key={k}><td className="font-mono" style={{ fontWeight: 600, whiteSpace: 'nowrap', padding: '6px 10px' }}>{k}</td><td className="font-mono" style={{ overflowWrap: 'anywhere', padding: '6px 10px' }}>{v}</td></tr>)}
    </tbody></table></div>
  );
}

/** Indents JSON text without parsing numbers. */
export function indentJson(text: string): string {
  let out = '';
  let depth = 0;
  const line = () => `\n${'  '.repeat(depth)}`;
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g)) {
    if (token === '{' || token === '[') out += token + (depth++, line());
    else if (token === '}' || token === ']') {
      depth--;
      out = /[{[]\s*$/.test(out.slice(-200)) ? out.trimEnd() + token : out + line() + token;
    } else if (token === ',') out += token + line();
    else if (token === ':') out += ': ';
    else out += token;
  }
  return out;
}
