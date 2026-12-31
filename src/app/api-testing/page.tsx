'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Clock, Plus, RefreshCw, Save, Send, Terminal, X } from 'lucide-react';
import { authAfterCurlEdit, buildCurlFromRequest } from '@/lib/curl-parser';
import { api, ApiError, withConfirmation } from '@/lib/client-api';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import CodeEditor from '@/components/CodeEditor';
import Tabs from '@/components/Tabs';
import GraphqlSchema, { INTROSPECTION } from '@/components/tester/GraphqlSchema';
import HistoryDrawer from '@/components/tester/HistoryDrawer';
import { AssertionsEditor, AuthEditor, authLabel, BodyEditor, ExtractEditor, KeyValueEditor, SettingsEditor } from '@/components/tester/RequestEditors';
import ResponsePanel from '@/components/tester/ResponsePanel';
import { fromCurl, fromSaved, loadTabs, METHODS, newTab, requestFields, sampleTab, storeTabs, type RequestTab } from '@/components/tester/model';

function Tester() {
  const endpointId = useSearchParams().get('endpointId');
  const { toast, confirm } = useToast();
  const workspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environmentId = useAppStore((s) => s.activeEnvironmentId);
  const activeEnv = useAppStore((s) => s.getActiveEnvironment)();
  const variables = useAppStore((s) => s.getActiveVariablesMap)();
  const settings = useAppStore((s) => s.settings);
  const refreshTick = useAppStore((s) => s.collectionsRefreshTick);
  const refreshCollections = useAppStore((s) => s.triggerCollectionsRefresh);

  const [tabs, setTabs] = useState<RequestTab[]>([]);
  const [activeId, setActiveId] = useState('');
  const [section, setSection] = useState('params');
  const [curlDraft, setCurlDraft] = useState('');
  const [responses, setResponses] = useState<Record<string, { current: any; previous: any }>>({});
  const [sending, setSending] = useState<Record<string, boolean>>({});
  const controllers = useRef<Record<string, AbortController>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [collections, setCollections] = useState<any[]>([]);
  const [saveTarget, setSaveTarget] = useState<{ collectionId: string; folderId: string; newName: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const open = useCallback((tab: RequestTab) => {
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.tabId);
  }, []);

  // Restore tabs; credentials of saved requests come back from the server.
  useEffect(() => {
    const restored = loadTabs();
    const initial = restored.length ? restored : [sampleTab()];
    setTabs(initial);
    setActiveId(initial[0].tabId);
    initial.filter((t) => t.secretsRemoved && t.endpointId).forEach((t) => {
      api(`/api/requests?id=${encodeURIComponent(t.endpointId!)}`).then((saved) => {
        const fresh = fromSaved(saved);
        const refill = (rows: RequestTab['headers'], from: RequestTab['headers']) => rows.map((r) => (r.value ? r : { ...r, value: from.find((x) => x.key === r.key)?.value ?? '' }));
        setTabs((prev) => prev.map((x) => (x.tabId !== t.tabId ? x : { ...x, secretsRemoved: false, body: x.body || fresh.body, auth: x.auth.type === fresh.auth.type ? { ...fresh.auth, ...Object.fromEntries(Object.entries(x.auth).filter(([, v]) => v !== '')), type: x.auth.type } : x.auth, headers: refill(x.headers, fresh.headers), queryParams: refill(x.queryParams, fresh.queryParams) })));
      }).catch(() => {});
    });
  }, []);
  useEffect(() => {
    if (!tabs.length) return;
    const save = () => storeTabs(tabs);
    const timer = setTimeout(save, 300);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [tabs]);

  useEffect(() => {
    api(`/api/collections?workspaceId=${encodeURIComponent(workspaceId)}`).then(setCollections).catch((err) => toast.error('Could not load collections', err.message));
  }, [workspaceId, refreshTick, toast]);

  // Deep link from Collections, search and history: ?endpointId=...
  useEffect(() => {
    if (!endpointId) return;
    api(`/api/requests?id=${encodeURIComponent(endpointId)}`).then((saved) => {
      setTabs((prev) => {
        const existing = prev.find((t) => t.endpointId === saved.id);
        if (existing) {
          setActiveId(existing.tabId);
          return prev;
        }
        const tab = fromSaved(saved, { tabId: `tab_${saved.id}`, endpointId: saved.id, collectionId: saved.collectionId, folderId: saved.folderId });
        setActiveId(tab.tabId);
        return [...prev, tab];
      });
    }).catch((err) => toast.error('Could not open the request', err.message));
  }, [endpointId, toast]);

  const tab = tabs.find((t) => t.tabId === activeId) ?? tabs[0];
  if (!tab) return null;
  const update = (patch: Partial<RequestTab>) => setTabs((prev) => prev.map((t) => (t.tabId === tab.tabId ? { ...t, ...patch } : t)));

  /** The cURL tab is a draft; apply it before the request is used or the tab is left. */
  const applyCurl = (): RequestTab => {
    if (section !== 'curl') return tab;
    const parsed = fromCurl(curlDraft);
    if (!parsed) {
      toast.warning('The cURL command has no URL', 'The request was not changed.');
      return tab;
    }
    // Leave the request alone unless the text was edited, since some auth types have no cURL form.
    if (curlDraft === buildCurlFromRequest(tab)) return tab;
    const patch = { ...parsed, auth: authAfterCurlEdit({ auth: parsed.auth, headers: parsed.headers ?? [] }, tab.auth) as RequestTab['auth'] };
    update(patch);
    return { ...tab, ...patch };
  };
  const changeSection = (next: string) => {
    if (next === 'curl') setCurlDraft(buildCurlFromRequest(tab));
    else applyCurl();
    setSection(next);
  };
  const selectTab = (id: string) => {
    applyCurl();
    setActiveId(id);
    const next = tabs.find((t) => t.tabId === id);
    if (section === 'curl' && next) setCurlDraft(buildCurlFromRequest(next));
  };
  const closeTab = (id: string) => {
    controllers.current[id]?.abort();
    const rest = tabs.filter((t) => t.tabId !== id);
    const next = rest.length ? rest : [newTab()];
    setTabs(next);
    if (id === tab.tabId) {
      setActiveId(next[Math.max(0, Math.min(next.length - 1, tabs.findIndex((t) => t.tabId === id) - 1))].tabId);
      setSection('params');
    }
  };

  const execute = async (request: RequestTab, extra: object = {}) => {
    const controller = (controllers.current[request.tabId] = new AbortController());
    return withConfirmation(confirm, async (flags) => {
      const res = await fetch('/api/execute', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...requestFields(request), collectionId: request.collectionId, folderId: request.folderId, ...extra, workspaceId, environmentId: environmentId || undefined, allowSelfSignedSsl: settings.allowSelfSignedSsl, timeoutMs: settings.defaultTimeoutMs, ...flags }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new ApiError(data?.error || `The server answered ${res.status}`, res.status, data?.code, data);
      return data;
    });
  };

  const send = async () => {
    const request = applyCurl();
    if (!request.url.trim()) return toast.warning('Enter a URL first');
    if (activeEnv?.isProduction && settings.prodProtection && settings.blockDestructive && request.method === 'DELETE') {
      return toast.error('DELETE is blocked in production', 'You can change this under Settings.');
    }
    const id = request.tabId;
    setSending((s) => ({ ...s, [id]: true }));
    try {
      const data = await execute(request);
      if (!data) return;
      setResponses((r) => ({ ...r, [id]: { current: data, previous: r[id]?.current ?? null } }));
    } catch (err: any) {
      if (err.name !== 'AbortError') toast.error('Could not send the request', err.message);
    } finally {
      setSending((s) => ({ ...s, [id]: false }));
    }
  };

  const save = async () => {
    const request = applyCurl();
    setSaving(true);
    try {
      const saved = await api('/api/requests', { ...requestFields(request), id: request.endpointId }, 'PUT');
      refreshCollections();
      toast.success('Request saved', saved.name);
    } catch (err: any) {
      toast.error('Could not save the request', err.message);
    } finally {
      setSaving(false);
    }
  };
  const saveAs = async () => {
    if (!saveTarget) return;
    const request = applyCurl();
    setSaving(true);
    try {
      let { collectionId } = saveTarget;
      if (!collectionId) collectionId = (await api('/api/collections', { workspaceId, name: saveTarget.newName.trim() })).id;
      const saved = await api('/api/requests', { ...requestFields(request), collectionId, folderId: saveTarget.folderId || null });
      update({ endpointId: saved.id, collectionId, folderId: saved.folderId, name: saved.name });
      setSaveTarget(null);
      refreshCollections();
      toast.success('Request saved', saved.name);
    } catch (err: any) {
      toast.error('Could not save the request', err.message);
    } finally {
      setSaving(false);
    }
  };

  const count = (rows: RequestTab['headers']) => rows.filter((r) => r.enabled && r.key).length || undefined;
  const busy = !!sending[tab.tabId];
  const response = responses[tab.tabId];
  const sections = [
    { id: 'params', label: 'Params', count: count(tab.queryParams) }, { id: 'auth', label: 'Authorization', count: tab.auth.type === 'none' ? undefined : authLabel(tab.auth.type) },
    { id: 'headers', label: 'Headers', count: count(tab.headers) }, { id: 'body', label: 'Body', count: tab.bodyType === 'none' ? undefined : tab.bodyType },
    { id: 'scripts', label: 'Pre-request', count: tab.preScript.trim() ? '•' : undefined }, { id: 'tests', label: 'Tests', count: tab.assertions.length + (tab.settings.extract?.length ?? 0) + (tab.postScript.trim() ? 1 : 0) || undefined },
    { id: 'settings', label: 'Settings' }, { id: 'curl', label: 'cURL' },
  ];
  const folders = collections.find((c) => c.id === saveTarget?.collectionId)?.folders ?? [];

  return (
    <div className="space-y-4" onKeyDown={(e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === 'Enter') { e.preventDefault(); if (!busy) send(); }
      if (e.key.toLowerCase() === 's') { e.preventDefault(); if (tab.endpointId) save(); else setSaveTarget({ collectionId: collections[0]?.id ?? '', folderId: '', newName: '' }); }
    }}>
      <h1 className="sr-only">API request tester</h1>
      <div className="tabs" style={{ flexWrap: 'nowrap' }} role="tablist" aria-label="Open requests">
        {tabs.map((t) => (
          <span key={t.tabId} style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
            <button type="button" role="tab" className="tab" aria-selected={t.tabId === tab.tabId} onClick={() => selectTab(t.tabId)} style={{ maxWidth: 230, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              <span className={`badge badge-${t.method.toLowerCase()}`} style={{ marginRight: 6 }}>{t.method}</span>{t.name}
            </button>
            <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} aria-label={`Close ${t.name}`} onClick={() => closeTab(t.tabId)}><X size={12} /></button>
          </span>
        ))}
        <button type="button" className="icon-btn" aria-label="New request" onClick={() => open(newTab())}><Plus size={15} /></button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="form-input" style={{ flex: '1 1 200px', maxWidth: 420, width: 'auto', fontWeight: 600 }} aria-label="Request name" value={tab.name} onChange={(e) => update({ name: e.target.value })} />
        {activeEnv?.isProduction && <span className="badge badge-delete">Production: {activeEnv.name}</span>}
        <span style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHistoryOpen(true)}><Clock size={13} /> History</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setSection('curl'); setCurlDraft(''); }}><Terminal size={13} /> Paste cURL</button>
          {tab.endpointId && <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={save}><Save size={13} /> Save</button>}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSaveTarget({ collectionId: tab.collectionId ?? collections[0]?.id ?? '', folderId: tab.folderId ?? '', newName: '' })}>{tab.endpointId ? 'Save as copy' : 'Save'}</button>
        </span>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input list="http-methods" className="form-input font-mono" style={{ width: 110, fontWeight: 700 }} aria-label="HTTP method" value={tab.method} onFocus={(e) => e.target.select()} onChange={(e) => update({ method: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} onBlur={() => !tab.method && update({ method: 'GET' })} />
        <datalist id="http-methods">{METHODS.map((m) => <option key={m} value={m} />)}</datalist>
        <input className="form-input font-mono" style={{ flex: '1 1 240px', width: 'auto' }} aria-label="Request URL" placeholder="https://api.example.com/users or {{baseUrl}}/users" value={tab.url}
          onChange={(e) => update({ url: e.target.value })}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            const parsed = /^\s*curl\s/i.test(text) ? fromCurl(text) : null;
            if (!parsed) return;
            e.preventDefault();
            update(parsed);
            toast.success('cURL command imported');
          }} />
        {busy ? <button type="button" className="btn btn-danger" onClick={() => controllers.current[tab.tabId]?.abort()}><RefreshCw size={14} className="animate-spin" /> Cancel</button> : <button type="button" className="btn btn-primary" onClick={send} title="Ctrl+Enter"><Send size={14} /> Send</button>}
      </div>

      <div className="split-pane">
        <section className="glass-card" style={{ padding: 14 }} aria-label="Request">
          <Tabs items={sections} active={section} onChange={changeSection} label="Request sections" />
          <div role="tabpanel" style={{ paddingTop: 12, minHeight: 320 }}>
            {section === 'params' && <KeyValueEditor rows={tab.queryParams} onChange={(queryParams) => update({ queryParams })} label="Parameter" />}
            {section === 'headers' && <KeyValueEditor rows={tab.headers} onChange={(headers) => update({ headers })} label="Header" />}
            {section === 'auth' && <><AuthEditor tab={tab} update={update} inherit="From folder or collection" />{tab.auth.type === 'inherit' && <p className="hint" style={{ marginTop: 8 }}>{tab.collectionId ? 'Set the shared authentication in the settings of the collection or folder.' : 'Save this request to a collection first. Until then it is sent without authentication.'}</p>}</>}
            {section === 'body' && (
              <>
                <BodyEditor tab={tab} update={update} variables={variables} onError={(m) => toast.error('Could not attach the file', m)} />
                {tab.bodyType === 'graphql' && <GraphqlSchema key={tab.tabId} load={async () => {
                  const r = await execute({ ...tab, method: 'POST', name: 'Schema introspection', body: JSON.stringify({ query: INTROSPECTION, variables: {} }), preScript: '', postScript: '', assertions: [], settings: {} });
                  return r?.error ? { error: r.error } : r?.body;
                }} />}
              </>
            )}
            {section === 'scripts' && <><p className="hint" style={{ marginBottom: 8 }}>Runs before the request. Change it through <code>pm.request</code>, or set variables with <code>pm.environment.set(name, value)</code>.</p><CodeEditor value={tab.preScript} onChange={(preScript) => update({ preScript })} language="javascript" minHeight="240px" /></>}
            {section === 'tests' && <><AssertionsEditor tab={tab} update={update} /><h3 style={{ fontSize: 12.5, margin: '18px 0 4px' }}>Save values as variables</h3><p className="hint" style={{ marginBottom: 8 }}>Later requests of the same run can use them as <code>{'{{name}}'}</code>.</p><ExtractEditor tab={tab} update={update} /><h3 style={{ fontSize: 12.5, margin: '18px 0 8px' }}>Test script</h3><CodeEditor value={tab.postScript} onChange={(postScript) => update({ postScript })} language="javascript" minHeight="180px" placeholder={"pm.test('returns a user', () => {\n  pm.expect(pm.response.json().id).to.be.a('number');\n});"} /></>}
            {section === 'settings' && <SettingsEditor tab={tab} update={update} defaultTimeoutMs={settings.defaultTimeoutMs} />}
            {section === 'curl' && <><p className="hint" style={{ marginBottom: 8 }}>Edit or paste a command. It is applied when you send, save or open another section.</p><CodeEditor value={curlDraft} onChange={setCurlDraft} language="shell" minHeight="260px" placeholder="curl https://api.example.com/users" /></>}
          </div>
        </section>
        <ResponsePanel tab={tab} response={response?.current} previous={response?.previous} loading={busy} onCopied={(what) => toast.success(`${what} copied`)} onApply={(patch, message) => { update(patch); toast.success(message); }} />
      </div>

      {historyOpen && <HistoryDrawer workspaceId={workspaceId} onClose={() => setHistoryOpen(false)} onOpen={(request) => { open(fromSaved(request)); setHistoryOpen(false); }} />}
      {saveTarget && (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && setSaveTarget(null)}>
          <form className="glass-panel space-y-4" role="dialog" aria-modal="true" aria-label="Save request" style={{ width: '100%', maxWidth: 420, padding: 22 }} onSubmit={(e) => { e.preventDefault(); saveAs(); }} onKeyDown={(e) => e.key === 'Escape' && setSaveTarget(null)}>
            <h2 style={{ fontSize: 15, fontWeight: 700 }}>Save request</h2>
            <label className="field">Name<input autoFocus className="form-input" value={tab.name} onChange={(e) => update({ name: e.target.value })} /></label>
            <label className="field">Collection
              <select className="form-select" value={saveTarget.collectionId} onChange={(e) => setSaveTarget({ ...saveTarget, collectionId: e.target.value, folderId: '' })}>
                {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value="">New collection</option>
              </select>
            </label>
            {!saveTarget.collectionId && <label className="field">New collection name<input required className="form-input" value={saveTarget.newName} onChange={(e) => setSaveTarget({ ...saveTarget, newName: e.target.value })} /></label>}
            {folders.length > 0 && (
              <label className="field">Folder
                <select className="form-select" value={saveTarget.folderId} onChange={(e) => setSaveTarget({ ...saveTarget, folderId: e.target.value })}>
                  <option value="">No folder</option>
                  {folders.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </label>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setSaveTarget(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving' : 'Save'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function ApiTestingPage() {
  return (
    <Suspense fallback={<p className="hint">Loading</p>}>
      <Tester />
    </Suspense>
  );
}
