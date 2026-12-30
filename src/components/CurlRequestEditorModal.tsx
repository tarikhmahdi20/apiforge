'use client';

import React, { useState, useEffect } from 'react';
import {
  Terminal,
  Sliders,
  Save,
  CopyPlus,
  Play,
  X,
  Copy,
  Check,
  Plus,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { parseCurlCommand, buildCurlFromRequest } from '@/lib/curl-parser';
import CodeEditor from '@/components/CodeEditor';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

export interface EditableEndpointModel {
  id?: string;
  collectionId: string;
  folderId?: string | null;
  name: string;
  method: string;
  url: string;
  headers: Array<{ key: string; value: string; enabled: boolean }>;
  queryParams: Array<{ key: string; value: string; enabled: boolean }>;
  bodyType: string;
  body: string;
  auth: {
    type: string;
    token?: string;
    username?: string;
    password?: string;
    key?: string;
    value?: string;
    in?: 'header' | 'query';
  };
  preScript?: string;
  postScript?: string;
  assertions?: Array<{ type: string; target?: string; path?: string; operator: string; expected: string }>;
}

interface CurlRequestEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  endpoint: EditableEndpointModel | null;
  collections?: Array<{ id: string; name: string; folders?: Array<{ id: string; name: string }> }>;
  onSaved?: (savedRequest: any, isNew: boolean) => void;
  initialMode?: 'curl' | 'builder';
}

export default function CurlRequestEditorModal({
  isOpen,
  onClose,
  endpoint,
  collections = [],
  onSaved,
  initialMode = 'curl',
}: CurlRequestEditorModalProps) {
  const { toast } = useToast();
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const getActiveVariablesMap = useAppStore((s) => s.getActiveVariablesMap);
  const settings = useAppStore((s) => s.settings);
  const triggerCollectionsRefresh = useAppStore((s) => s.triggerCollectionsRefresh);

  const [activeTab, setActiveTab] = useState<'curl' | 'builder'>(initialMode);
  const [builderSubTab, setBuilderSubTab] = useState<
    'params' | 'headers' | 'auth' | 'body' | 'scripts' | 'assertions'
  >('headers');

  const [name, setName] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('');
  const [headers, setHeaders] = useState<Array<{ key: string; value: string; enabled: boolean }>>([]);
  const [queryParams, setQueryParams] = useState<Array<{ key: string; value: string; enabled: boolean }>>([]);
  const [bodyType, setBodyType] = useState('none');
  const [body, setBody] = useState('');
  const [auth, setAuth] = useState<EditableEndpointModel['auth']>({ type: 'none' });
  const [preScript, setPreScript] = useState('');
  const [postScript, setPostScript] = useState('');
  const [assertions, setAssertions] = useState<
    Array<{ type: string; target?: string; path?: string; operator: string; expected: string }>
  >([]);

  const [curlText, setCurlText] = useState('');
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [liveResponse, setLiveResponse] = useState<any>(null);

  useEffect(() => {
    if (!isOpen || !endpoint) return;
    setActiveTab(initialMode);
    setName(endpoint.name || 'New Endpoint');
    setCollectionId(endpoint.collectionId || collections[0]?.id || '');
    setFolderId(endpoint.folderId || '');
    setMethod((endpoint.method || 'GET').toUpperCase());
    setUrl(endpoint.url || '');
    const initHeaders = Array.isArray(endpoint.headers)
      ? endpoint.headers.map((h) => ({ key: h.key || '', value: String(h.value ?? ''), enabled: h.enabled !== false }))
      : [];
    const initParams = Array.isArray(endpoint.queryParams)
      ? endpoint.queryParams.map((q) => ({ key: q.key || '', value: String(q.value ?? ''), enabled: q.enabled !== false }))
      : [];
    setHeaders(initHeaders);
    setQueryParams(initParams);
    setBodyType(endpoint.bodyType || 'none');
    setBody(typeof endpoint.body === 'string' ? endpoint.body : JSON.stringify(endpoint.body ?? '', null, 2));
    setAuth(endpoint.auth && endpoint.auth.type ? endpoint.auth : { type: 'none' });
    setPreScript(endpoint.preScript || '');
    setPostScript(endpoint.postScript || '');
    setAssertions(Array.isArray(endpoint.assertions) ? endpoint.assertions : []);
    setLiveResponse(null);

    const generated = buildCurlFromRequest({
      method: endpoint.method || 'GET',
      url: endpoint.url || '',
      headers: initHeaders,
      queryParams: initParams,
      bodyType: endpoint.bodyType || 'none',
      body: endpoint.body || '',
      auth: endpoint.auth,
    });
    setCurlText(generated);
  }, [isOpen, endpoint, initialMode]);

  if (!isOpen || !endpoint) return null;

  const activeVariables = getActiveVariablesMap();
  const selectedCollectionObj = collections.find((c) => c.id === collectionId);
  const availableFolders = selectedCollectionObj?.folders || [];

  // Sync structured fields -> cURL text when switching from Builder -> cURL
  const syncBuilderToCurl = () => {
    const generated = buildCurlFromRequest({
      method,
      url,
      headers,
      queryParams,
      bodyType,
      body,
      auth,
    });
    setCurlText(generated);
  };

  // Sync edited cURL text -> structured fields immediately
  const applyCurlToStructuredFields = (rawCurl: string): {
    method: string;
    url: string;
    headers: Array<{ key: string; value: string; enabled: boolean }>;
    queryParams: Array<{ key: string; value: string; enabled: boolean }>;
    bodyType: string;
    body: string;
    auth: any;
  } => {
    const parsed = parseCurlCommand(rawCurl);
    if (parsed.url) {
      setMethod(parsed.method);
      setUrl(parsed.url);
      setHeaders(parsed.headers.map((h) => ({ key: h.key, value: h.value, enabled: h.enabled })));
      setQueryParams(parsed.queryParams.map((q) => ({ key: q.key, value: q.value, enabled: q.enabled })));
      setBodyType(parsed.bodyType);
      setBody(parsed.body);
      setAuth(parsed.auth || { type: 'none' });
      if (!name || name === 'New Endpoint') {
        setName(parsed.name || `${parsed.method} ${parsed.url}`);
      }
      return {
        method: parsed.method,
        url: parsed.url,
        headers: parsed.headers.map((h) => ({ key: h.key, value: h.value, enabled: h.enabled })),
        queryParams: parsed.queryParams.map((q) => ({ key: q.key, value: q.value, enabled: q.enabled })),
        bodyType: parsed.bodyType,
        body: parsed.body,
        auth: parsed.auth || { type: 'none' },
      };
    }
    return { method, url, headers, queryParams, bodyType, body, auth };
  };

  const handleTabSwitch = (nextTab: 'curl' | 'builder') => {
    if (nextTab === activeTab) return;
    if (activeTab === 'curl' && nextTab === 'builder') {
      applyCurlToStructuredFields(curlText);
    } else if (activeTab === 'builder' && nextTab === 'curl') {
      syncBuilderToCurl();
    }
    setActiveTab(nextTab);
  };

  const buildCurrentPayload = () => {
    if (activeTab === 'curl') {
      const synced = applyCurlToStructuredFields(curlText);
      return {
        collectionId,
        folderId: folderId || null,
        name: name.trim() || `${synced.method} ${synced.url}`,
        method: synced.method,
        url: synced.url,
        headers: synced.headers,
        queryParams: synced.queryParams,
        bodyType: synced.bodyType,
        body: synced.body,
        auth: synced.auth,
        preScript,
        postScript,
        assertions,
      };
    }
    return {
      collectionId,
      folderId: folderId || null,
      name: name.trim() || `${method} ${url}`,
      method,
      url,
      headers,
      queryParams,
      bodyType,
      body,
      auth,
      preScript,
      postScript,
      assertions,
    };
  };

  const handleSave = async (saveAsNew: boolean) => {
    const payload = buildCurrentPayload();
    if (!payload.collectionId) {
      toast.warning('Missing Collection', 'Please select a target collection.');
      return;
    }
    if (!payload.url || !payload.url.trim()) {
      toast.warning('Missing URL', 'Ensure a valid endpoint URL is present in the cURL or URL field.');
      return;
    }

    setSaving(true);
    try {
      const isUpdatingExisting = Boolean(endpoint.id) && !saveAsNew;
      const res = await fetch('/api/requests', {
        method: isUpdatingExisting ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isUpdatingExisting ? { id: endpoint.id, ...payload } : payload
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error('Save Failed', data.error || 'Unable to save endpoint');
        return;
      }

      toast.success(
        isUpdatingExisting ? 'Endpoint Saved!' : 'Saved as New Endpoint!',
        `"${data.name}" (${data.method}) has been persisted to your collection.`
      );
      triggerCollectionsRefresh();
      if (onSaved) onSaved(data, !isUpdatingExisting);
      onClose();
    } catch (err: any) {
      toast.error('Save Error', err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleTestLive = async () => {
    const payload = buildCurrentPayload();
    if (!payload.url) {
      toast.warning('Missing URL', 'Provide a valid URL before executing.');
      return;
    }
    setTesting(true);
    setLiveResponse(null);
    try {
      const res = await fetch('/api/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          environmentId: activeEnvironmentId,
          allowSelfSignedSsl: settings.allowSelfSignedSsl,
          timeoutMs: settings.defaultTimeoutMs,
        }),
      });
      const data = await res.json();
      setLiveResponse(data);
    } catch (err: any) {
      toast.error('Execution Failed', err.message);
    } finally {
      setTesting(false);
    }
  };

  const handleCopyCurl = () => {
    const textToCopy =
      activeTab === 'curl'
        ? curlText
        : buildCurlFromRequest({ method, url, headers, queryParams, bodyType, body, auth });
    navigator.clipboard.writeText(textToCopy);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 1800);
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 998 }}>
      <div
        className="glass-panel"
        style={{
          width: '100%',
          maxWidth: '980px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 22px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span className={`badge badge-${method.toLowerCase()}`}>{method}</span>
            <div>
              <h2 style={{ fontSize: '15.5px', fontWeight: 800 }}>
                {endpoint.id ? 'Edit Collection Endpoint & cURL' : 'Add Endpoint to Collection'}
              </h2>
              <p style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                Edit raw cURL or structured parameters with live bidirectional sync &amp; save directly to PostgreSQL
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button type="button" onClick={handleCopyCurl} className="btn btn-secondary btn-sm">
              {copiedCurl ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
              {copiedCurl ? 'Copied cURL' : 'Copy cURL'}
            </button>
            <button type="button" onClick={onClose} className="btn btn-secondary btn-sm">
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Metadata Row: Endpoint Name + Collection + Folder */}
        <div
          className="p-3 sm:px-5 bg-[color:var(--bg-inset)] border-b border-[color:var(--border-color)] grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5"
        >
          <div className={collections.length > 0 ? 'sm:col-span-2' : ''}>
            <label style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Endpoint Name
            </label>
            <input
              type="text"
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Create Customer Order"
              style={{ marginTop: '4px' }}
            />
          </div>

          {collections.length > 0 && (
            <>
              <div>
                <label style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Collection
                </label>
                <select
                  className="form-select"
                  style={{ width: '100%', marginTop: '4px' }}
                  value={collectionId}
                  onChange={(e) => {
                    setCollectionId(e.target.value);
                    setFolderId('');
                  }}
                >
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Folder (Optional)
                </label>
                <select
                  className="form-select"
                  style={{ width: '100%', marginTop: '4px' }}
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                >
                  <option value="">(Root / Ungrouped)</option>
                  {availableFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      📁 {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>

        {/* Mode Switcher Tabs */}
        <div
          className="p-2.5 sm:px-5 border-b border-[color:var(--border-color)] flex items-center justify-between gap-2 flex-wrap"
        >
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={() => handleTabSwitch('curl')}
              className={activeTab === 'curl' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
            >
              <Terminal size={14} /> Editable cURL Command
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch('builder')}
              className={activeTab === 'builder' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
            >
              <Sliders size={14} /> Structured Request Builder
            </button>
          </div>

          <button
            type="button"
            onClick={handleTestLive}
            disabled={testing}
            className="btn btn-success btn-sm"
          >
            {testing ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
            {testing ? 'Sending...' : 'Test Request Live'}
          </button>
        </div>

        {/* Body Content */}
        <div style={{ padding: '18px 22px', overflowY: 'auto', flex: 1 }}>
          {activeTab === 'curl' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Modify the cURL command directly (method <code>-X</code>, URL, query string, <code>--header</code>,{' '}
                <code>-u</code> Basic Auth, or <code>--data-raw</code> JSON payload) and click{' '}
                <strong style={{ color: 'var(--text-secondary)' }}>Save Changes to Collection</strong>.
              </div>
              <CodeEditor
                value={curlText}
                onChange={(val) => setCurlText(val)}
                language="shell"
                label="EDITABLE CURL COMMAND"
                minHeight="240px"
                maxHeight="340px"
                variables={activeVariables}
                placeholder="curl --location --request GET 'https://api.example.com/v1/items' --header 'Authorization: Bearer {{token}}'"
              />
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Method + URL bar */}
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  className="form-select shrink-0 sm:w-[130px] font-bold"
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="form-input font-mono flex-1 min-w-0"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://api.example.com/v1/resource or {{baseUrl}}/items"
                />
              </div>

              {/* Builder Sub-tabs */}
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-1">
                {[
                  { id: 'params', label: `Query Params (${queryParams.length})` },
                  { id: 'headers', label: `Headers (${headers.length})` },
                  { id: 'auth', label: `Auth (${auth.type})` },
                  { id: 'body', label: `Body (${bodyType})` },
                  { id: 'scripts', label: 'Pre / Post Scripts' },
                  { id: 'assertions', label: `Assertions (${assertions.length})` },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setBuilderSubTab(st.id as any)}
                    className={
                      builderSubTab === st.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'
                    }
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              {builderSubTab === 'params' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {queryParams.map((qp, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        checked={qp.enabled}
                        onChange={(e) => {
                          const copy = [...queryParams];
                          copy[idx].enabled = e.target.checked;
                          setQueryParams(copy);
                        }}
                      />
                      <input
                        className="form-input font-mono"
                        placeholder="Param key"
                        value={qp.key}
                        onChange={(e) => {
                          const copy = [...queryParams];
                          copy[idx].key = e.target.value;
                          setQueryParams(copy);
                        }}
                      />
                      <input
                        className="form-input font-mono"
                        placeholder="Param value"
                        value={qp.value}
                        onChange={(e) => {
                          const copy = [...queryParams];
                          copy[idx].value = e.target.value;
                          setQueryParams(copy);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setQueryParams(queryParams.filter((_, i) => i !== idx))}
                        className="btn btn-danger btn-sm"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setQueryParams([...queryParams, { key: '', value: '', enabled: true }])}
                    className="btn btn-secondary btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                  >
                    <Plus size={12} /> Add Query Param
                  </button>
                </div>
              )}

              {builderSubTab === 'headers' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {headers.map((h, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="checkbox"
                        checked={h.enabled}
                        onChange={(e) => {
                          const copy = [...headers];
                          copy[idx].enabled = e.target.checked;
                          setHeaders(copy);
                        }}
                      />
                      <input
                        className="form-input font-mono"
                        placeholder="Header name (e.g. Authorization)"
                        value={h.key}
                        onChange={(e) => {
                          const copy = [...headers];
                          copy[idx].key = e.target.value;
                          setHeaders(copy);
                        }}
                      />
                      <input
                        className="form-input font-mono"
                        placeholder="Header value"
                        value={h.value}
                        onChange={(e) => {
                          const copy = [...headers];
                          copy[idx].value = e.target.value;
                          setHeaders(copy);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setHeaders(headers.filter((_, i) => i !== idx))}
                        className="btn btn-danger btn-sm"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setHeaders([...headers, { key: '', value: '', enabled: true }])}
                    className="btn btn-secondary btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                  >
                    <Plus size={12} /> Add Header
                  </button>
                </div>
              )}

              {builderSubTab === 'auth' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <select
                    className="form-select"
                    value={auth.type || 'none'}
                    onChange={(e) => setAuth({ ...auth, type: e.target.value })}
                    style={{ maxWidth: '240px' }}
                  >
                    <option value="none">No Auth</option>
                    <option value="bearer">Bearer Token</option>
                    <option value="basic">Basic Auth</option>
                    <option value="apiKey">API Key</option>
                  </select>

                  {auth.type === 'bearer' && (
                    <input
                      className="form-input font-mono"
                      placeholder="Bearer token or {{token}}"
                      value={auth.token || ''}
                      onChange={(e) => setAuth({ ...auth, token: e.target.value })}
                    />
                  )}
                  {auth.type === 'basic' && (
                    <div className="grid-cols-2">
                      <input
                        className="form-input"
                        placeholder="Username"
                        value={auth.username || ''}
                        onChange={(e) => setAuth({ ...auth, username: e.target.value })}
                      />
                      <input
                        type="password"
                        className="form-input"
                        placeholder="Password"
                        value={auth.password || ''}
                        onChange={(e) => setAuth({ ...auth, password: e.target.value })}
                      />
                    </div>
                  )}
                  {auth.type === 'apiKey' && (
                    <div className="grid-cols-3">
                      <input
                        className="form-input font-mono"
                        placeholder="Key name (e.g. X-API-Key)"
                        value={auth.key || ''}
                        onChange={(e) => setAuth({ ...auth, key: e.target.value })}
                      />
                      <input
                        className="form-input font-mono"
                        placeholder="Key value or {{apiKey}}"
                        value={auth.value || ''}
                        onChange={(e) => setAuth({ ...auth, value: e.target.value })}
                      />
                      <select
                        className="form-select"
                        value={auth.in || 'header'}
                        onChange={(e) => setAuth({ ...auth, in: e.target.value as 'header' | 'query' })}
                      >
                        <option value="header">Send in Header</option>
                        <option value="query">Send in Query Param</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              {builderSubTab === 'body' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {['none', 'json', 'raw', 'x-www-form-urlencoded', 'graphql'].map((bt) => (
                      <button
                        key={bt}
                        type="button"
                        onClick={() => setBodyType(bt)}
                        className={bodyType === bt ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                      >
                        {bt}
                      </button>
                    ))}
                  </div>
                  {bodyType !== 'none' && (
                    <CodeEditor
                      value={body}
                      onChange={setBody}
                      language={bodyType === 'json' ? 'json' : 'text'}
                      minHeight="170px"
                      variables={activeVariables}
                    />
                  )}
                </div>
              )}

              {builderSubTab === 'scripts' && (
                <div className="grid-cols-2">
                  <div>
                    <CodeEditor
                      value={preScript}
                      onChange={setPreScript}
                      language="javascript"
                      label="Pre-Request Script (JS)"
                      minHeight="150px"
                      placeholder="// pm.environment.set('nonce', Date.now());"
                    />
                  </div>
                  <div>
                    <CodeEditor
                      value={postScript}
                      onChange={setPostScript}
                      language="javascript"
                      label="Post-Response / Test Script (JS)"
                      minHeight="150px"
                      placeholder="// pm.test('Status 200', () => pm.response.to.have.status(200));"
                    />
                  </div>
                </div>
              )}

              {builderSubTab === 'assertions' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {assertions.map((a, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <select
                        className="form-select"
                        value={a.type}
                        onChange={(e) => {
                          const copy = [...assertions];
                          copy[idx].type = e.target.value;
                          setAssertions(copy);
                        }}
                      >
                        <option value="status">HTTP Status</option>
                        <option value="responseTime">Response Time (ms)</option>
                        <option value="jsonpath">JSONPath</option>
                        <option value="header">Header</option>
                        <option value="bodyContains">Body Contains</option>
                      </select>
                      {(a.type === 'jsonpath' || a.type === 'header') && (
                        <input
                          className="form-input font-mono"
                          placeholder={a.type === 'jsonpath' ? '$.data.id' : 'Content-Type'}
                          value={a.path || a.target || ''}
                          onChange={(e) => {
                            const copy = [...assertions];
                            copy[idx].path = e.target.value;
                            copy[idx].target = e.target.value;
                            setAssertions(copy);
                          }}
                        />
                      )}
                      <select
                        className="form-select"
                        value={a.operator}
                        onChange={(e) => {
                          const copy = [...assertions];
                          copy[idx].operator = e.target.value;
                          setAssertions(copy);
                        }}
                      >
                        <option value="equals">equals</option>
                        <option value="notEquals">notEquals</option>
                        <option value="contains">contains</option>
                        <option value="lessThan">lessThan</option>
                        <option value="greaterThan">greaterThan</option>
                        <option value="exists">exists</option>
                      </select>
                      <input
                        className="form-input font-mono"
                        placeholder="Expected value"
                        value={a.expected}
                        onChange={(e) => {
                          const copy = [...assertions];
                          copy[idx].expected = e.target.value;
                          setAssertions(copy);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setAssertions(assertions.filter((_, i) => i !== idx))}
                        className="btn btn-danger btn-sm"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setAssertions([...assertions, { type: 'status', operator: 'equals', expected: '200' }])
                    }
                    className="btn btn-secondary btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                  >
                    <Plus size={12} /> Add Assertion
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Live Test Preview Result */}
          {liveResponse && (
            <div
              style={{
                marginTop: '16px',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                padding: '12px',
                background: 'var(--bg-inset)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700 }}>Live Execution Result:</span>
                  <span
                    className={
                      liveResponse.statusCode >= 200 && liveResponse.statusCode < 400
                        ? 'badge badge-passed'
                        : 'badge badge-failed'
                    }
                  >
                    HTTP {liveResponse.statusCode || 'ERR'}
                  </span>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {liveResponse.responseTime} ms
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setLiveResponse(null)}
                  className="btn btn-secondary btn-sm"
                >
                  Hide
                </button>
              </div>
              <CodeEditor
                value={
                  typeof liveResponse.body === 'object'
                    ? JSON.stringify(liveResponse.body, null, 2)
                    : String(liveResponse.body ?? '')
                }
                readOnly
                language="json"
                label="LIVE RESPONSE BODY"
                minHeight="120px"
                maxHeight="200px"
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: '14px 22px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            background: 'var(--bg-inset)',
          }}
        >
          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
            {endpoint.id ? (
              <span>Editing saved endpoint ID: <code>{endpoint.id.slice(0, 8)}...</code></span>
            ) : (
              <span>Creating new endpoint in selected collection</span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={onClose} disabled={saving} className="btn btn-secondary">
              Cancel
            </button>
            {endpoint.id && (
              <button
                type="button"
                onClick={() => handleSave(true)}
                disabled={saving}
                className="btn btn-secondary"
              >
                <CopyPlus size={14} /> Save as Copy
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={saving}
              className="btn btn-primary"
            >
              {saving ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
              {endpoint.id ? 'Save Changes to Collection' : 'Save Endpoint to Collection'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

