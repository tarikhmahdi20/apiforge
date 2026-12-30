'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Plug, Send, Unplug } from 'lucide-react';
import { api, download, streamApi } from '@/lib/client-api';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import { KeyValueEditor } from '@/components/tester/RequestEditors';
import type { Row } from '@/components/tester/model';

interface Entry { at: number; kind: 'in' | 'out' | 'info' | 'error'; text: string; note?: string }
const MAX_ENTRIES = 1000;
const KIND = { in: 'Received', out: 'Sent', info: 'Status', error: 'Error' };

export default function RealtimePage() {
  const { toast } = useToast();
  const environmentId = useAppStore((s) => s.activeEnvironmentId);
  const settings = useAppStore((s) => s.settings);
  const [protocol, setProtocol] = useState<'websocket' | 'sse'>('websocket');
  const [url, setUrl] = useState('');
  const [headers, setHeaders] = useState<Row[]>([]);
  const [subprotocols, setSubprotocols] = useState('');
  const [state, setState] = useState<'closed' | 'connecting' | 'open'>('closed');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState('');
  const session = useRef('');
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);

  const add = (entry: Omit<Entry, 'at'>) => setEntries((prev) => [...prev.slice(-MAX_ENTRIES + 1), { ...entry, at: Date.now() }]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const el = log.current;
    // Follow new messages unless the user has scrolled up to read.
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [entries]);

  const connect = async () => {
    abort.current = new AbortController();
    setState('connecting');
    try {
      await streamApi('/api/realtime', { protocol, url, headers: headers.filter((h) => h.enabled && h.key), subprotocols: subprotocols.split(',').map((s) => s.trim()).filter(Boolean), environmentId, allowSelfSignedSsl: settings.allowSelfSignedSsl }, (event, data) => {
        if (event === 'open') {
          session.current = data.id;
          setState('open');
          add({ kind: 'info', text: 'Connected' });
        } else if (event === 'message') add({ kind: 'in', text: data.data, note: [data.event, data.id && `id ${data.id}`, data.binary && 'binary, base64', `${data.size} B`].filter(Boolean).join(', ') });
        else if (event === 'failure') add({ kind: 'error', text: data.error });
        else if (event === 'close') add({ kind: 'info', text: `Closed${data.code ? ` (${data.code}${data.reason ? `, ${data.reason}` : ''})` : ''}` });
      }, abort.current.signal);
    } catch (err: any) {
      add(err.name === 'AbortError' ? { kind: 'info', text: 'Disconnected' } : { kind: 'error', text: err.message });
    } finally {
      session.current = '';
      setState('closed');
    }
  };
  const send = async () => {
    if (!message || state !== 'open') return;
    try {
      await api(`/api/realtime/${encodeURIComponent(session.current)}`, { data: message });
      add({ kind: 'out', text: message });
      setMessage('');
    } catch (err: any) {
      toast.error('Could not send the message', err.message);
    }
  };
  const shown = entries.filter((e) => !filter || e.text.toLowerCase().includes(filter.toLowerCase()));
  const locked = state !== 'closed';

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>Realtime client</h1>
        <p className="hint">Connect to WebSocket and server-sent event endpoints through the APIForge server.</p>
      </div>
      <form className="glass-card space-y-4" onSubmit={(e) => { e.preventDefault(); connect(); }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select className="form-select" aria-label="Protocol" disabled={locked} value={protocol} onChange={(e) => setProtocol(e.target.value as any)}><option value="websocket">WebSocket</option><option value="sse">Server-sent events</option></select>
          <input required disabled={locked} className="form-input font-mono" style={{ flex: '1 1 240px', width: 'auto' }} aria-label="URL" placeholder={protocol === 'websocket' ? 'wss://example.com/socket' : 'https://example.com/events'} value={url} onChange={(e) => setUrl(e.target.value)} />
          {locked ? <button key="stop" type="button" className="btn btn-danger" onClick={() => abort.current?.abort()}><Unplug size={14} /> {state === 'open' ? 'Disconnect' : 'Cancel'}</button> : <button key="go" type="submit" className="btn btn-primary"><Plug size={14} /> Connect</button>}
        </div>
        <details><summary className="hint" style={{ cursor: 'pointer' }}>Headers{protocol === 'websocket' ? ' and subprotocols' : ''}</summary>
          <div className="space-y-4" style={{ paddingTop: 10 }}>
            <KeyValueEditor rows={headers} onChange={setHeaders} label="Header" />
            {protocol === 'websocket' && <label className="field">Subprotocols, separated by commas<input className="form-input font-mono" value={subprotocols} onChange={(e) => setSubprotocols(e.target.value)} /></label>}
          </div>
        </details>
      </form>
      <section className="glass-card" style={{ padding: 14 }} aria-label="Messages">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>{state === 'open' ? 'Connected' : state === 'connecting' ? 'Connecting' : 'Not connected'}</strong>
          <input type="search" className="form-input" style={{ width: 'auto', flex: '1 1 140px', maxWidth: 260, marginLeft: 'auto' }} aria-label="Filter messages" placeholder="Filter messages" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button type="button" className="btn btn-secondary btn-sm" disabled={!entries.length} onClick={() => download('messages.json', JSON.stringify(entries, null, 2), 'application/json')}>Export</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!entries.length} onClick={() => setEntries([])}>Clear</button>
        </div>
        <div ref={log} role="log" style={{ height: 360, overflow: 'auto', background: 'var(--code-bg)', color: 'var(--code-text)', border: '1px solid var(--border-color)', borderRadius: 8 }}>
          {!shown.length && <p className="hint" style={{ padding: 14 }}>{filter ? 'No messages match.' : 'Messages appear here.'}</p>}
          {shown.map((e, i) => (
            <div key={i} style={{ padding: '7px 12px', borderBottom: '1px solid var(--border-color)', fontSize: 12 }}>
              <span className="hint"><strong style={{ color: e.kind === 'error' ? 'var(--danger)' : e.kind === 'out' ? 'var(--info)' : e.kind === 'in' ? 'var(--success)' : undefined }}>{KIND[e.kind]}</strong> {new Date(e.at).toLocaleTimeString()} {e.note}</span>
              <pre className="font-mono" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.text}</pre>
            </div>
          ))}
        </div>
        {protocol === 'websocket' && (
          <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'flex-end' }}>
            <textarea className="form-input font-mono" rows={2} aria-label="Message to send" placeholder="Message. Ctrl+Enter sends it." value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
            <button type="button" className="btn btn-primary" disabled={state !== 'open' || !message} onClick={send}><Send size={14} /> Send</button>
          </div>
        )}
      </section>
    </div>
  );
}
