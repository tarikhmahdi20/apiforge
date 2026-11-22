'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Send,
  Plus,
  Trash2,
  Terminal,
  Save,
  CopyPlus,
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  X,
  Code2,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { parseCurlCommand, buildCurlFromRequest } from '@/lib/curl-parser';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import CodeEditor from '@/components/CodeEditor';

interface RequestTabModel {
  tabId: string;
  endpointId?: string;
  collectionId?: string;
  folderId?: string | null;
  name: string;
  method: string;
  url: string;
  headers: Array<{ key: string; value: string; enabled: boolean }>;
  queryParams: Array<{ key: string; value: string; enabled: boolean }>;
  bodyType: 'none' | 'json' | 'raw' | 'x-www-form-urlencoded' | 'graphql';
  body: string;
  auth: {
    type: 'none' | 'bearer' | 'basic' | 'apiKey';
    token?: string;
    username?: string;
    password?: string;
    key?: string;
    value?: string;
    in?: 'header' | 'query';
  };
  preScript: string;
  postScript: string;
  assertions: Array<{
    type: string;
    target?: string;
    path?: string;
    operator: string;
    expected: string;
  }>;
}

const createDefaultTab = (idx = 1): RequestTabModel => ({
  tabId: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  name: idx === 1 ? 'Get Sample User' : `Untitled Request ${idx}`,
  method: 'GET',
  url: 'https://jsonplaceholder.typicode.com/users/1',
  headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
  queryParams: [],
  bodyType: 'none',
  body: '',
  auth: { type: 'none', in: 'header' },
  preScript: `// Example: pm.environment.set('reqTimestamp', Date.now());`,
  postScript: `pm.test('Status code is 200', () => {\n  pm.response.to.have.status(200);\n});`,
  assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
});

const STORAGE_KEY = 'apiforge-tester-tabs-v2';

function generateCodeSnippet(tab: RequestTabModel, lang: 'curl' | 'fetch' | 'axios' | 'python' | 'go'): string {
  const activeHeaders: Record<string, string> = {};
  tab.headers.filter((h) => h.enabled && h.key).forEach((h) => (activeHeaders[h.key] = h.value));
  if (tab.auth.type === 'bearer' && tab.auth.token) {
    activeHeaders['Authorization'] = `Bearer ${tab.auth.token}`;
  } else if (tab.auth.type === 'apiKey' && tab.auth.key && tab.auth.in !== 'query') {
    activeHeaders[tab.auth.key] = tab.auth.value || '';
  }
  if (tab.bodyType === 'json' && !activeHeaders['Content-Type']) {
    activeHeaders['Content-Type'] = 'application/json';
  }

  let fullUrl = tab.url;
  const activeParams = tab.queryParams.filter((q) => q.enabled && q.key);
  if (tab.auth.type === 'apiKey' && tab.auth.key && tab.auth.in === 'query') {
    activeParams.push({ key: tab.auth.key, value: tab.auth.value || '', enabled: true });
  }
  if (activeParams.length > 0 && !fullUrl.includes('?')) {
    fullUrl += '?' + activeParams.map((q) => `${encodeURIComponent(q.key)}=${encodeURIComponent(q.value)}`).join('&');
  }

  if (lang === 'curl') {
    return buildCurlFromRequest({
      method: tab.method,
      url: tab.url,
      headers: tab.headers,
      queryParams: tab.queryParams,
      bodyType: tab.bodyType,
      body: tab.body,
      auth: tab.auth,
    });
  }

  if (lang === 'fetch') {
    const hasBody = !['GET', 'HEAD'].includes(tab.method) && tab.bodyType !== 'none' && tab.body;
    return `const response = await fetch(${JSON.stringify(fullUrl)}, {
  method: ${JSON.stringify(tab.method)},
  headers: ${JSON.stringify(activeHeaders, null, 4)},${hasBody ? `\n  body: ${JSON.stringify(tab.body)},` : ''}
});
const data = await response.json();
console.log(response.status, data);`;
  }

  if (lang === 'axios') {
    const hasBody = !['GET', 'HEAD'].includes(tab.method) && tab.bodyType !== 'none' && tab.body;
    let dataExpr = 'undefined';
    if (hasBody) {
      try {
        dataExpr = JSON.stringify(JSON.parse(tab.body), null, 2);
      } catch {
        dataExpr = JSON.stringify(tab.body);
      }
    }
    return `import axios from 'axios';

const { status, data } = await axios({
  method: ${JSON.stringify(tab.method.toLowerCase())},
  url: ${JSON.stringify(fullUrl)},
  headers: ${JSON.stringify(activeHeaders, null, 2)},${hasBody ? `\n  data: ${dataExpr},` : ''}
});
console.log(status, data);`;
  }

  if (lang === 'python') {
    const hasBody = !['GET', 'HEAD'].includes(tab.method) && tab.bodyType !== 'none' && tab.body;
    return `import requests

url = ${JSON.stringify(fullUrl)}
headers = ${JSON.stringify(activeHeaders, null, 2)}
${hasBody ? `payload = ${JSON.stringify(tab.body)}\n` : ''}response = requests.request(${JSON.stringify(tab.method)}, url, headers=headers${hasBody ? ', data=payload' : ''})
print(response.status_code)
print(response.text)`;
  }

  return `package main

import (
\t"fmt"
\t"io"
\t"net/http"${!['GET', 'HEAD'].includes(tab.method) && tab.bodyType !== 'none' && tab.body ? `\n\t"strings"` : ''}
)

func main() {
\turl := ${JSON.stringify(fullUrl)}
\treq, _ := http.NewRequest(${JSON.stringify(tab.method)}, url, ${
    !['GET', 'HEAD'].includes(tab.method) && tab.bodyType !== 'none' && tab.body
      ? `strings.NewReader(${JSON.stringify(tab.body)})`
      : 'nil'
  })
${Object.entries(activeHeaders)
  .map(([k, v]) => `\treq.Header.Add(${JSON.stringify(k)}, ${JSON.stringify(v)})`)
  .join('\n')}
\tres, err := http.DefaultClient.Do(req)
\tif err != nil {
\t\tpanic(err)
\t}
\tdefer res.Body.Close()
\tbody, _ := io.ReadAll(res.Body)
\tfmt.Println(res.Status)
\tfmt.Println(string(body))
}`;
}

function ApiTestingContent() {
  const searchParams = useSearchParams();
  const { toast, confirm } = useToast();

  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const getActiveEnvironment = useAppStore((s) => s.getActiveEnvironment);
  const getActiveVariablesMap = useAppStore((s) => s.getActiveVariablesMap);
  const settings = useAppStore((s) => s.settings);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);
  const triggerCollectionsRefresh = useAppStore((s) => s.triggerCollectionsRefresh);

  const [tabs, setTabs] = useState<RequestTabModel[]>([createDefaultTab(1)]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [reqSubTab, setReqSubTab] = useState<
    'params' | 'headers' | 'auth' | 'body' | 'curl' | 'prescript' | 'postscript' | 'assertions'
  >('headers');
  const [resSubTab, setResSubTab] = useState<'body' | 'headers' | 'assertions' | 'console' | 'snippets'>('body');
  const [snippetLang, setSnippetLang] = useState<'curl' | 'fetch' | 'axios' | 'python' | 'go'>('curl');

  const [curlDraft, setCurlDraft] = useState('');
  const [responsesByTab, setResponsesByTab] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(false);

  // Collections list for saving
  const [collections, setCollections] = useState<any[]>([]);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveAsNewMode, setSaveAsNewMode] = useState(false);
  const [targetCollectionId, setTargetCollectionId] = useState('');
  const [targetFolderId, setTargetFolderId] = useState('');
  const [saving, setSaving] = useState(false);

  // Paste cURL Modal
  const [showCurlModal, setShowCurlModal] = useState(false);
  const [pasteCurlInput, setPasteCurlInput] = useState('');

  // Load persisted tabs once
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setTabs(parsed);
          setActiveTabId(parsed[0].tabId);
          return;
        }
      }
    } catch {}
    const initial = createDefaultTab(1);
    setTabs([initial]);
    setActiveTabId(initial.tabId);
  }, []);

  useEffect(() => {
    if (tabs.length > 0) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs));
      } catch {}
    }
  }, [tabs]);

  // Fetch collections for Save picker & deep-linking
  const loadCollections = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/collections?workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`
      );
      const data = await res.json();
      if (Array.isArray(data)) {
        setCollections(data);
        if (!targetCollectionId && data[0]?.id) {
          setTargetCollectionId(data[0].id);
        }
      }
    } catch {}
  }, [activeWorkspaceId, targetCollectionId]);

  useEffect(() => {
    loadCollections();
  }, [loadCollections, collectionsRefreshTick]);

  // Handle ?endpointId=... deep link from Collections or Command Palette
  useEffect(() => {
    const endpointId = searchParams.get('endpointId');
    if (!endpointId) return;

    fetch(`/api/requests?id=${encodeURIComponent(endpointId)}`)
      .then((r) => r.json())
      .then((ep) => {
        if (!ep || !ep.id) return;
        setTabs((prev) => {
          const existing = prev.find((t) => t.endpointId === ep.id);
          if (existing) {
            setActiveTabId(existing.tabId);
            return prev;
          }
          const loadedTab: RequestTabModel = {
            tabId: `tab_${ep.id}`,
            endpointId: ep.id,
            collectionId: ep.collectionId,
            folderId: ep.folderId || null,
            name: ep.name || 'Saved Request',
            method: (ep.method || 'GET').toUpperCase(),
            url: ep.url || '',
            headers: Array.isArray(ep.headers)
              ? ep.headers.map((h: any) => ({
                  key: h.key || '',
                  value: String(h.value ?? ''),
                  enabled: h.enabled !== false,
                }))
              : [],
            queryParams: Array.isArray(ep.queryParams)
              ? ep.queryParams.map((q: any) => ({
                  key: q.key || '',
                  value: String(q.value ?? ''),
                  enabled: q.enabled !== false,
                }))
              : [],
            bodyType: (ep.bodyType as any) || 'none',
            body: typeof ep.body === 'string' ? ep.body : JSON.stringify(ep.body ?? '', null, 2),
            auth: ep.auth && ep.auth.type ? ep.auth : { type: 'none', in: 'header' },
            preScript: ep.preScript || '',
            postScript: ep.postScript || '',
            assertions: Array.isArray(ep.assertions) ? ep.assertions : [],
          };
          setActiveTabId(loadedTab.tabId);
          return [...prev, loadedTab];
        });
      })
      .catch(() => {});
  }, [searchParams]);

  const currentTab = tabs.find((t) => t.tabId === activeTabId) || tabs[0];
  const currentResponse = currentTab ? responsesByTab[currentTab.tabId] : null;
  const activeVariables = getActiveVariablesMap();
  const activeEnv = getActiveEnvironment();

  const updateCurrentTab = (patch: Partial<RequestTabModel>) => {
    if (!currentTab) return;
    setTabs((prev) =>
      prev.map((t) => (t.tabId === currentTab.tabId ? { ...t, ...patch } : t))
    );
  };

  // Sync cURL draft whenever switching into the cURL sub-tab
  const handleSelectReqSubTab = (next: typeof reqSubTab) => {
    if (reqSubTab === 'curl' && next !== 'curl' && curlDraft.trim()) {
      const parsed = parseCurlCommand(curlDraft);
      if (parsed.url) {
        updateCurrentTab({
          method: parsed.method,
          url: parsed.url,
          headers: parsed.headers.map((h) => ({ key: h.key, value: h.value, enabled: h.enabled })),
          queryParams: parsed.queryParams.map((q) => ({ key: q.key, value: q.value, enabled: q.enabled })),
          bodyType: parsed.bodyType as any,
          body: parsed.body,
          auth: (parsed.auth as any) || { type: 'none' },
        });
      }
    } else if (next === 'curl' && currentTab) {
      setCurlDraft(
        buildCurlFromRequest({
          method: currentTab.method,
          url: currentTab.url,
          headers: currentTab.headers,
          queryParams: currentTab.queryParams,
          bodyType: currentTab.bodyType,
          body: currentTab.body,
          auth: currentTab.auth,
        })
      );
    }
    setReqSubTab(next);
  };

  const getEffectiveTabForSendOrSave = (): RequestTabModel => {
    if (reqSubTab === 'curl' && curlDraft.trim()) {
      const parsed = parseCurlCommand(curlDraft);
      if (parsed.url) {
        const merged: RequestTabModel = {
          ...currentTab,
          method: parsed.method,
          url: parsed.url,
          headers: parsed.headers.map((h) => ({ key: h.key, value: h.value, enabled: h.enabled })),
          queryParams: parsed.queryParams.map((q) => ({ key: q.key, value: q.value, enabled: q.enabled })),
          bodyType: parsed.bodyType as any,
          body: parsed.body,
          auth: (parsed.auth as any) || { type: 'none' },
        };
        updateCurrentTab(merged);
        return merged;
      }
    }
    return currentTab;
  };

  // Execute HTTP Request with Production Safety Checks
  const handleSend = async () => {
    const tab = getEffectiveTabForSendOrSave();
    if (!tab || !tab.url.trim()) {
      toast.warning('Missing URL', 'Please enter a valid target URL.');
      return;
    }

    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(tab.method.toUpperCase());
    if (activeEnv?.isProduction && settings.prodProtection && isMutating) {
      if (settings.blockDestructive && tab.method.toUpperCase() === 'DELETE') {
        toast.error(
          'Blocked by Production Guard',
          `DELETE requests are disabled on production environment "${activeEnv.name}". Adjust in Settings if needed.`
        );
        return;
      }
      if (settings.requireConfirmation) {
        const proceed = await confirm({
          title: `Production Environment Warning (${activeEnv.name})`,
          message: `You are about to send a ${tab.method} request against production environment "${activeEnv.name}". Proceed?`,
          confirmLabel: `Send ${tab.method}`,
          danger: true,
        });
        if (!proceed) return;
      }
    }

    setLoading(true);
    try {
      const res = await fetch('/api/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: tab.method,
          url: tab.url,
          headers: tab.headers,
          queryParams: tab.queryParams,
          bodyType: tab.bodyType,
          body: tab.body,
          auth: tab.auth,
          preScript: tab.preScript,
          postScript: tab.postScript,
          assertions: tab.assertions,
          environmentId: activeEnvironmentId || undefined,
          allowSelfSignedSsl: settings.allowSelfSignedSsl,
          timeoutMs: settings.defaultTimeoutMs,
        }),
      });
      const data = await res.json();
      setResponsesByTab((prev) => ({ ...prev, [tab.tabId]: data }));
      if (data.capturedVariables && Object.keys(data.capturedVariables).length > 0) {
        toast.info(
          'Variables Captured',
          `Script extracted: ${Object.keys(data.capturedVariables).join(', ')}`
        );
      }
    } catch (err: any) {
      toast.error('Request Failed', err.message);
    } finally {
      setLoading(false);
    }
  };

  // Direct Save to Linked Collection Endpoint (PUT /api/requests)
  const handleDirectUpdateInCollection = async () => {
    const tab = getEffectiveTabForSendOrSave();
    if (!tab?.endpointId) {
      setSaveAsNewMode(true);
      setShowSaveModal(true);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/requests', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: tab.endpointId,
          collectionId: tab.collectionId,
          folderId: tab.folderId || null,
          name: tab.name,
          method: tab.method,
          url: tab.url,
          headers: tab.headers,
          queryParams: tab.queryParams,
          bodyType: tab.bodyType,
          body: tab.body,
          auth: tab.auth,
          preScript: tab.preScript,
          postScript: tab.postScript,
          assertions: tab.assertions,
        }),
      });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || 'Failed to save changes');
      toast.success('Saved to Collection!', `"${updated.name}" updated in PostgreSQL.`);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Update Failed', err.message);
    } finally {
      setSaving(false);
    }
  };

  // Save As New Endpoint Modal Handler (POST /api/requests)
  const handleSaveModalSubmit = async () => {
    const tab = getEffectiveTabForSendOrSave();
    if (!targetCollectionId) {
      toast.warning('No Collection Selected', 'Create or import a collection first.');
      return;
    }
    setSaving(true);
    try {
      const isUpdate = Boolean(tab.endpointId) && !saveAsNewMode;
      const res = await fetch('/api/requests', {
        method: isUpdate ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: isUpdate ? tab.endpointId : undefined,
          collectionId: targetCollectionId,
          folderId: targetFolderId || null,
          name: tab.name || `${tab.method} ${tab.url}`,
          method: tab.method,
          url: tab.url,
          headers: tab.headers,
          queryParams: tab.queryParams,
          bodyType: tab.bodyType,
          body: tab.body,
          auth: tab.auth,
          preScript: tab.preScript,
          postScript: tab.postScript,
          assertions: tab.assertions,
        }),
      });
      const savedReq = await res.json();
      if (!res.ok) throw new Error(savedReq.error || 'Failed to save request');

      updateCurrentTab({
        endpointId: savedReq.id,
        collectionId: savedReq.collectionId,
        folderId: savedReq.folderId || null,
        name: savedReq.name,
      });
      setShowSaveModal(false);
      triggerCollectionsRefresh();
      toast.success('Request Saved!', `"${savedReq.name}" saved to collection.`);
    } catch (err: any) {
      toast.error('Save Error', err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleImportCurlIntoTab = () => {
    if (!pasteCurlInput.trim()) return;
    const parsed = parseCurlCommand(pasteCurlInput);
    if (!parsed.url) {
      toast.warning('Invalid cURL', 'Could not detect a valid URL in the pasted cURL command.');
      return;
    }
    updateCurrentTab({
      name: parsed.name || currentTab.name,
      method: parsed.method,
      url: parsed.url,
      headers: parsed.headers.map((h) => ({ key: h.key, value: h.value, enabled: h.enabled })),
      queryParams: parsed.queryParams.map((q) => ({ key: q.key, value: q.value, enabled: q.enabled })),
      bodyType: parsed.bodyType as any,
      body: parsed.body,
      auth: (parsed.auth as any) || { type: 'none' },
    });
    setCurlDraft(pasteCurlInput.trim());
    setShowCurlModal(false);
    setPasteCurlInput('');
    toast.success('cURL Imported', `${parsed.method} ${parsed.url}`);
  };

  const addNewTab = () => {
    const next = createDefaultTab(tabs.length + 1);
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.tabId);
  };

  const closeTab = (tabId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tabs.length <= 1) {
      const reset = createDefaultTab(1);
      setTabs([reset]);
      setActiveTabId(reset.tabId);
      return;
    }
    const filtered = tabs.filter((t) => t.tabId !== tabId);
    setTabs(filtered);
    if (activeTabId === tabId) {
      setActiveTabId(filtered[filtered.length - 1].tabId);
    }
  };

  if (!currentTab) return null;

  const selectedCollectionObj = collections.find((c) => c.id === targetCollectionId);
  const availableFolders = selectedCollectionObj?.folders || [];

  return (
    <div className="space-y-4">
      {/* Multi-Tab Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          overflowX: 'auto',
          paddingBottom: '4px',
          borderBottom: '1px solid #1e293b',
        }}
      >
        {tabs.map((tab) => {
          const active = tab.tabId === currentTab.tabId;
          return (
            <div
              key={tab.tabId}
              onClick={() => {
                setActiveTabId(tab.tabId);
                if (reqSubTab === 'curl') {
                  setCurlDraft(
                    buildCurlFromRequest({
                      method: tab.method,
                      url: tab.url,
                      headers: tab.headers,
                      queryParams: tab.queryParams,
                      bodyType: tab.bodyType,
                      body: tab.body,
                      auth: tab.auth,
                    })
                  );
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '7px 12px',
                borderRadius: '8px 8px 0 0',
                cursor: 'pointer',
                background: active ? 'rgba(99, 102, 241, 0.18)' : 'rgba(15, 23, 42, 0.65)',
                border: active ? '1px solid rgba(99, 102, 241, 0.45)' : '1px solid #1e293b',
                borderBottom: active ? '2px solid #6366f1' : '1px solid #1e293b',
                whiteSpace: 'nowrap',
              }}
            >
              <span className={`badge badge-${tab.method.toLowerCase()}`} style={{ fontSize: '9.5px' }}>
                {tab.method}
              </span>
              <span style={{ fontSize: '12px', fontWeight: active ? 700 : 500, maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {tab.name}
              </span>
              {tab.endpointId && (
                <span title="Linked to saved collection endpoint" style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
              )}
              <button
                type="button"
                onClick={(e) => closeTab(tab.tabId, e)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer', padding: '1px' }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}

        <button type="button" onClick={addNewTab} className="btn btn-secondary btn-sm" title="New Request Tab">
          <Plus size={13} />
        </button>
      </div>

      {/* Request Name + Save / Paste cURL Action Row */}
      <div className="flex items-center justify-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: '240px' }}>
          <input
            type="text"
            className="form-input"
            style={{ maxWidth: '340px', fontWeight: 700 }}
            value={currentTab.name}
            onChange={(e) => updateCurrentTab({ name: e.target.value })}
            placeholder="Endpoint Name..."
          />
          {activeEnv?.isProduction && (
            <span
              style={{
                fontSize: '11px',
                padding: '4px 10px',
                borderRadius: '6px',
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#f87171',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <ShieldAlert size={13} /> Production Env ({activeEnv.name})
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setShowCurlModal(true)}
            className="btn btn-secondary btn-sm"
          >
            <Terminal size={13} color="#818cf8" /> Paste cURL
          </button>
          <button
            type="button"
            onClick={() => openImportModal(null)}
            className="btn btn-secondary btn-sm"
          >
            <Upload size={13} color="#38bdf8" /> Import Collection
          </button>

          {currentTab.endpointId && (
            <button
              type="button"
              onClick={handleDirectUpdateInCollection}
              disabled={saving}
              className="btn btn-primary btn-sm"
              title="Update this endpoint directly inside its PostgreSQL collection"
            >
              <Save size={13} /> {saving ? 'Saving...' : 'Save Changes to Collection'}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSaveAsNewMode(true);
              if (currentTab.collectionId) setTargetCollectionId(currentTab.collectionId);
              if (currentTab.folderId) setTargetFolderId(currentTab.folderId);
              setShowSaveModal(true);
            }}
            className="btn btn-secondary btn-sm"
          >
            <CopyPlus size={13} color="#34d399" /> {currentTab.endpointId ? 'Save As Copy' : 'Save to Collection'}
          </button>
        </div>
      </div>

      {/* URL & Send Bar */}
      <div
        className="glass-card"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '10px 14px',
        }}
      >
        <select
          value={currentTab.method}
          onChange={(e) => updateCurrentTab({ method: e.target.value })}
          className="form-select"
          style={{ width: '115px', fontWeight: 800 }}
        >
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={currentTab.url}
          onChange={(e) => updateCurrentTab({ url: e.target.value })}
          onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && handleSend()}
          placeholder="https://api.example.com/v1/orders or {{baseUrl}}/users/:id"
          className="form-input font-mono"
          style={{ flex: 1 }}
        />

        <button
          type="button"
          onClick={handleSend}
          disabled={loading}
          className="btn btn-primary"
          style={{ padding: '9px 22px', fontWeight: 700 }}
        >
          {loading ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
          {loading ? 'Sending...' : 'Send'}
        </button>
      </div>

      {/* Main Split Workspace: Left Request Builder / Right Response Inspector */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 1fr', gap: '16px', minHeight: '540px' }}>
        {/* Left: Request Configuration */}
        <div className="glass-card flex-col" style={{ gap: '14px' }}>
          <div
            style={{
              display: 'flex',
              gap: '6px',
              borderBottom: '1px solid #1e293b',
              paddingBottom: '10px',
              overflowX: 'auto',
            }}
          >
            {[
              { id: 'params', label: `Params (${currentTab.queryParams.filter((q) => q.enabled && q.key).length})` },
              { id: 'headers', label: `Headers (${currentTab.headers.filter((h) => h.enabled && h.key).length})` },
              { id: 'auth', label: `Auth (${currentTab.auth.type})` },
              { id: 'body', label: `Body (${currentTab.bodyType})` },
              { id: 'curl', label: 'Editable cURL' },
              { id: 'prescript', label: 'Pre-Script' },
              { id: 'postscript', label: 'Tests / Post-Script' },
              { id: 'assertions', label: `Assertions (${currentTab.assertions.length})` },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => handleSelectReqSubTab(st.id as any)}
                className={reqSubTab === st.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                style={{ whiteSpace: 'nowrap' }}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, overflowY: 'auto' }}>
            {reqSubTab === 'params' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {currentTab.queryParams.map((qp, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={qp.enabled}
                      onChange={(e) => {
                        const copy = [...currentTab.queryParams];
                        copy[idx].enabled = e.target.checked;
                        updateCurrentTab({ queryParams: copy });
                      }}
                    />
                    <input
                      className="form-input font-mono"
                      placeholder="Query key"
                      value={qp.key}
                      onChange={(e) => {
                        const copy = [...currentTab.queryParams];
                        copy[idx].key = e.target.value;
                        updateCurrentTab({ queryParams: copy });
                      }}
                    />
                    <input
                      className="form-input font-mono"
                      placeholder="Value or {{variable}}"
                      value={qp.value}
                      onChange={(e) => {
                        const copy = [...currentTab.queryParams];
                        copy[idx].value = e.target.value;
                        updateCurrentTab({ queryParams: copy });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentTab({
                          queryParams: currentTab.queryParams.filter((_, i) => i !== idx),
                        })
                      }
                      className="btn btn-danger btn-sm"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateCurrentTab({
                      queryParams: [...currentTab.queryParams, { key: '', value: '', enabled: true }],
                    })
                  }
                  className="btn btn-secondary btn-sm"
                  style={{ alignSelf: 'flex-start' }}
                >
                  <Plus size={12} /> Add Query Parameter
                </button>
              </div>
            )}

            {reqSubTab === 'headers' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' }}>
                  {[
                    { key: 'Content-Type', value: 'application/json' },
                    { key: 'Accept', value: 'application/json' },
                    { key: 'X-Request-ID', value: '{{$uuid}}' },
                    { key: 'Host', value: '{{virtualHost}}' },
                  ].map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => {
                        if (!currentTab.headers.some((h) => h.key.toLowerCase() === preset.key.toLowerCase())) {
                          updateCurrentTab({
                            headers: [...currentTab.headers, { ...preset, enabled: true }],
                          });
                        }
                      }}
                      className="btn btn-secondary btn-sm"
                      style={{ fontSize: '10.5px', padding: '3px 8px' }}
                    >
                      + {preset.key}
                    </button>
                  ))}
                </div>

                {currentTab.headers.map((h, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={h.enabled}
                      onChange={(e) => {
                        const copy = [...currentTab.headers];
                        copy[idx].enabled = e.target.checked;
                        updateCurrentTab({ headers: copy });
                      }}
                    />
                    <input
                      className="form-input font-mono"
                      placeholder="Header name"
                      value={h.key}
                      onChange={(e) => {
                        const copy = [...currentTab.headers];
                        copy[idx].key = e.target.value;
                        updateCurrentTab({ headers: copy });
                      }}
                    />
                    <input
                      className="form-input font-mono"
                      placeholder="Header value or {{token}}"
                      value={h.value}
                      onChange={(e) => {
                        const copy = [...currentTab.headers];
                        copy[idx].value = e.target.value;
                        updateCurrentTab({ headers: copy });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentTab({
                          headers: currentTab.headers.filter((_, i) => i !== idx),
                        })
                      }
                      className="btn btn-danger btn-sm"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateCurrentTab({
                      headers: [...currentTab.headers, { key: '', value: '', enabled: true }],
                    })
                  }
                  className="btn btn-secondary btn-sm"
                  style={{ alignSelf: 'flex-start' }}
                >
                  <Plus size={12} /> Add Header
                </button>
              </div>
            )}

            {reqSubTab === 'auth' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <select
                  className="form-select"
                  style={{ maxWidth: '240px' }}
                  value={currentTab.auth.type}
                  onChange={(e) =>
                    updateCurrentTab({ auth: { ...currentTab.auth, type: e.target.value as any } })
                  }
                >
                  <option value="none">No Auth</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                  <option value="apiKey">API Key (Header or Query)</option>
                </select>

                {currentTab.auth.type === 'bearer' && (
                  <input
                    className="form-input font-mono"
                    placeholder="Bearer token or {{accessToken}}"
                    value={currentTab.auth.token || ''}
                    onChange={(e) =>
                      updateCurrentTab({ auth: { ...currentTab.auth, token: e.target.value } })
                    }
                  />
                )}

                {currentTab.auth.type === 'basic' && (
                  <div className="grid-cols-2">
                    <input
                      className="form-input"
                      placeholder="Username"
                      value={currentTab.auth.username || ''}
                      onChange={(e) =>
                        updateCurrentTab({ auth: { ...currentTab.auth, username: e.target.value } })
                      }
                    />
                    <input
                      type="password"
                      className="form-input"
                      placeholder="Password"
                      value={currentTab.auth.password || ''}
                      onChange={(e) =>
                        updateCurrentTab({ auth: { ...currentTab.auth, password: e.target.value } })
                      }
                    />
                  </div>
                )}

                {currentTab.auth.type === 'apiKey' && (
                  <div className="grid-cols-3">
                    <input
                      className="form-input font-mono"
                      placeholder="Key name (e.g. X-API-Key)"
                      value={currentTab.auth.key || ''}
                      onChange={(e) =>
                        updateCurrentTab({ auth: { ...currentTab.auth, key: e.target.value } })
                      }
                    />
                    <input
                      className="form-input font-mono"
                      placeholder="Key value or {{apiKey}}"
                      value={currentTab.auth.value || ''}
                      onChange={(e) =>
                        updateCurrentTab({ auth: { ...currentTab.auth, value: e.target.value } })
                      }
                    />
                    <select
                      className="form-select"
                      value={currentTab.auth.in || 'header'}
                      onChange={(e) =>
                        updateCurrentTab({ auth: { ...currentTab.auth, in: e.target.value as any } })
                      }
                    >
                      <option value="header">In Header</option>
                      <option value="query">In Query Param</option>
                    </select>
                  </div>
                )}
              </div>
            )}

            {reqSubTab === 'body' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {(['none', 'json', 'raw', 'x-www-form-urlencoded', 'graphql'] as const).map((bt) => (
                    <button
                      key={bt}
                      type="button"
                      onClick={() => updateCurrentTab({ bodyType: bt })}
                      className={
                        currentTab.bodyType === bt ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'
                      }
                    >
                      {bt}
                    </button>
                  ))}
                </div>
                {currentTab.bodyType !== 'none' && (
                  <CodeEditor
                    value={currentTab.body}
                    onChange={(val) => updateCurrentTab({ body: val })}
                    language={currentTab.bodyType === 'json' ? 'json' : 'text'}
                    minHeight="240px"
                    variables={activeVariables}
                    placeholder={
                      currentTab.bodyType === 'graphql'
                        ? '{"query": "{ users { id name } }", "variables": {}}'
                        : '{\n  "orderId": "{{$uuid}}",\n  "amount": 1500\n}'
                    }
                  />
                )}
              </div>
            )}

            {reqSubTab === 'curl' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <p style={{ fontSize: '12px', color: '#94a3b8' }}>
                  Edit the raw cURL directly — switching tabs, clicking <strong>Send</strong>, or clicking{' '}
                  <strong>Save Changes to Collection</strong> syncs all flags, headers, auth, and body automatically.
                </p>
                <CodeEditor
                  value={curlDraft}
                  onChange={setCurlDraft}
                  language="shell"
                  label="BIDIRECTIONAL EDITABLE CURL"
                  minHeight="260px"
                  variables={activeVariables}
                />
              </div>
            )}

            {reqSubTab === 'prescript' && (
              <CodeEditor
                value={currentTab.preScript}
                onChange={(val) => updateCurrentTab({ preScript: val })}
                language="javascript"
                label="PRE-REQUEST SANDBOX SCRIPT (PM.* API)"
                minHeight="240px"
                placeholder="// pm.environment.set('nonce', Date.now());"
              />
            )}

            {reqSubTab === 'postscript' && (
              <CodeEditor
                value={currentTab.postScript}
                onChange={(val) => updateCurrentTab({ postScript: val })}
                language="javascript"
                label="POST-RESPONSE / TEST SCRIPT (PM.TEST & TOKEN EXTRACTION)"
                minHeight="240px"
                placeholder="// const json = pm.response.json();\n// pm.environment.set('authToken', json.token);"
              />
            )}

            {reqSubTab === 'assertions' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {currentTab.assertions.map((a, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      className="form-select"
                      style={{ width: '140px' }}
                      value={a.type}
                      onChange={(e) => {
                        const copy = [...currentTab.assertions];
                        copy[idx].type = e.target.value;
                        updateCurrentTab({ assertions: copy });
                      }}
                    >
                      <option value="status">HTTP Status</option>
                      <option value="responseTime">Latency (ms)</option>
                      <option value="jsonpath">JSONPath</option>
                      <option value="header">Header</option>
                      <option value="bodyContains">Body Contains</option>
                    </select>

                    {(a.type === 'jsonpath' || a.type === 'header') && (
                      <input
                        className="form-input font-mono"
                        style={{ width: '140px' }}
                        placeholder={a.type === 'jsonpath' ? '$.id' : 'Content-Type'}
                        value={a.path || a.target || ''}
                        onChange={(e) => {
                          const copy = [...currentTab.assertions];
                          copy[idx].path = e.target.value;
                          copy[idx].target = e.target.value;
                          updateCurrentTab({ assertions: copy });
                        }}
                      />
                    )}

                    <select
                      className="form-select"
                      style={{ width: '130px' }}
                      value={a.operator}
                      onChange={(e) => {
                        const copy = [...currentTab.assertions];
                        copy[idx].operator = e.target.value;
                        updateCurrentTab({ assertions: copy });
                      }}
                    >
                      <option value="equals">equals</option>
                      <option value="notEquals">notEquals</option>
                      <option value="contains">contains</option>
                      <option value="notContains">notContains</option>
                      <option value="lessThan">lessThan</option>
                      <option value="greaterThan">greaterThan</option>
                      <option value="exists">exists</option>
                      <option value="notExists">notExists</option>
                    </select>

                    {a.operator !== 'exists' && a.operator !== 'notExists' && (
                      <input
                        className="form-input font-mono"
                        style={{ flex: 1, minWidth: '100px' }}
                        placeholder="Expected"
                        value={a.expected}
                        onChange={(e) => {
                          const copy = [...currentTab.assertions];
                          copy[idx].expected = e.target.value;
                          updateCurrentTab({ assertions: copy });
                        }}
                      />
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentTab({
                          assertions: currentTab.assertions.filter((_, i) => i !== idx),
                        })
                      }
                      className="btn btn-danger btn-sm"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateCurrentTab({
                      assertions: [
                        ...currentTab.assertions,
                        { type: 'status', operator: 'equals', expected: '200' },
                      ],
                    })
                  }
                  className="btn btn-secondary btn-sm"
                  style={{ alignSelf: 'flex-start' }}
                >
                  <Plus size={12} /> Add Declarative Assertion
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Response Inspector */}
        <div className="glass-card flex-col" style={{ gap: '12px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: '1px solid #1e293b',
              paddingBottom: '10px',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '13.5px', fontWeight: 800 }}>Response</span>
              {currentResponse && (
                <span
                  className={`badge ${
                    currentResponse.statusCode >= 200 && currentResponse.statusCode < 300
                      ? 'badge-passed'
                      : 'badge-failed'
                  }`}
                >
                  {currentResponse.statusCode > 0
                    ? `HTTP ${currentResponse.statusCode} ${currentResponse.statusText || ''}`
                    : 'NETWORK ERROR'}
                </span>
              )}
            </div>

            {currentResponse && (
              <div style={{ display: 'flex', gap: '12px', fontSize: '11.5px', color: '#94a3b8' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Clock size={12} color="#fbbf24" /> {currentResponse.responseTime}ms
                </span>
                <span>{((currentResponse.responseSize || 0) / 1024).toFixed(2)} KB</span>
              </div>
            )}
          </div>

          {/* Response Sub-tabs */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'body', label: 'Body' },
              { id: 'headers', label: `Headers (${Object.keys(currentResponse?.headers || {}).length})` },
              {
                id: 'assertions',
                label: `Assertions (${currentResponse?.assertions?.length || 0})`,
              },
              {
                id: 'console',
                label: `Console & Vars (${(currentResponse?.logs?.length || 0) + Object.keys(currentResponse?.capturedVariables || {}).length})`,
              },
              { id: 'snippets', label: 'Code Snippets' },
            ].map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => setResSubTab(rt.id as any)}
                className={resSubTab === rt.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
              >
                {rt.label}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, overflowY: 'auto' }}>
            {resSubTab === 'snippets' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {[
                    { id: 'curl', label: 'cURL' },
                    { id: 'fetch', label: 'JS Fetch' },
                    { id: 'axios', label: 'Axios' },
                    { id: 'python', label: 'Python Requests' },
                    { id: 'go', label: 'Go net/http' },
                  ].map((sl) => (
                    <button
                      key={sl.id}
                      type="button"
                      onClick={() => setSnippetLang(sl.id as any)}
                      className={snippetLang === sl.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                    >
                      <Code2 size={12} /> {sl.label}
                    </button>
                  ))}
                </div>
                <CodeEditor
                  value={generateCodeSnippet(currentTab, snippetLang)}
                  readOnly
                  language={snippetLang === 'curl' ? 'shell' : 'javascript'}
                  label={`${snippetLang.toUpperCase()} SNIPPET`}
                  minHeight="280px"
                />
              </div>
            ) : !currentResponse && !loading ? (
              <div
                style={{
                  height: '100%',
                  minHeight: '280px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#64748b',
                  gap: '8px',
                  textAlign: 'center',
                }}
              >
                <Send size={30} />
                <div style={{ fontSize: '13px', fontWeight: 600 }}>
                  Click <strong>Send</strong> (or press <code>Ctrl + Enter</code>) to inspect live response
                </div>
              </div>
            ) : loading ? (
              <div
                style={{
                  height: '100%',
                  minHeight: '280px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#818cf8',
                  gap: '10px',
                }}
              >
                <RefreshCw size={28} className="animate-spin" />
                <span>Executing request &amp; sandbox scripts...</span>
              </div>
            ) : (
              <>
                {resSubTab === 'body' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {currentResponse.error && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          background: 'rgba(239, 68, 68, 0.14)',
                          border: '1px solid rgba(239, 68, 68, 0.35)',
                          color: '#fca5a5',
                          fontSize: '12px',
                        }}
                      >
                        <strong>Error:</strong> {currentResponse.error}
                      </div>
                    )}
                    <CodeEditor
                      value={
                        typeof currentResponse.body === 'object'
                          ? JSON.stringify(currentResponse.body, null, 2)
                          : String(currentResponse.body ?? '')
                      }
                      readOnly
                      language="json"
                      label="RESPONSE PAYLOAD"
                      minHeight="320px"
                    />
                  </div>
                )}

                {resSubTab === 'headers' && (
                  <div className="table-wrapper">
                    <table className="custom-table">
                      <thead>
                        <tr>
                          <th>Header</th>
                          <th>Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(currentResponse.headers || {}).map(([k, v]) => (
                          <tr key={k}>
                            <td className="font-mono" style={{ fontWeight: 700 }}>{k}</td>
                            <td className="font-mono" style={{ color: '#38bdf8', wordBreak: 'break-all' }}>
                              {String(v)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {resSubTab === 'assertions' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {(currentResponse.assertions || []).length === 0 ? (
                      <p style={{ fontSize: '12px', color: '#64748b' }}>No assertions configured.</p>
                    ) : (
                      currentResponse.assertions.map((a: any, idx: number) => (
                        <div
                          key={idx}
                          style={{
                            padding: '8px 12px',
                            borderRadius: '8px',
                            background: a.passed ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                            border: `1px solid ${a.passed ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: '12px',
                          }}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {a.passed ? <CheckCircle2 size={15} color="#10b981" /> : <XCircle size={15} color="#ef4444" />}
                            {a.message || a.name}
                          </span>
                          <strong style={{ color: a.passed ? '#34d399' : '#f87171' }}>
                            {a.passed ? 'PASSED' : 'FAILED'}
                          </strong>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {resSubTab === 'console' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', marginBottom: '6px' }}>
                        CAPTURED RUNTIME VARIABLES
                      </div>
                      {Object.keys(currentResponse.capturedVariables || {}).length === 0 ? (
                        <div style={{ fontSize: '12px', color: '#64748b' }}>
                          No variables set via <code>pm.environment.set()</code> or token auto-extraction.
                        </div>
                      ) : (
                        <CodeEditor
                          value={JSON.stringify(currentResponse.capturedVariables, null, 2)}
                          readOnly
                          language="json"
                          minHeight="100px"
                        />
                      )}
                    </div>
                    <div>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', marginBottom: '6px' }}>
                        SCRIPT CONSOLE LOGS
                      </div>
                      <CodeEditor
                        value={(currentResponse.logs || []).join('\n') || 'No console output.'}
                        readOnly
                        language="text"
                        minHeight="120px"
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Paste cURL Modal */}
      {showCurlModal && (
        <div className="modal-overlay">
          <div className="glass-panel" style={{ width: '100%', maxWidth: '620px', padding: '24px' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '12px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Terminal size={18} color="#818cf8" /> Import Raw cURL Command
              </h2>
              <button onClick={() => setShowCurlModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>
            <CodeEditor
              value={pasteCurlInput}
              onChange={setPasteCurlInput}
              language="shell"
              minHeight="180px"
              placeholder="curl --location --request POST 'https://jsonplaceholder.typicode.com/posts' --header 'Content-Type: application/json' --data-raw '{&quot;title&quot;:&quot;APIForge&quot;}'"
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '14px' }}>
              <button
                type="button"
                onClick={() =>
                  setPasteCurlInput(
                    `curl --location --request POST 'https://jsonplaceholder.typicode.com/posts' \\\n  --header 'Content-Type: application/json' \\\n  --header 'Authorization: Bearer {{token}}' \\\n  --data-raw '{\n    "title": "Enterprise Order",\n    "userId": 1\n  }'`
                  )
                }
                className="btn btn-secondary btn-sm"
              >
                Load Generic POST Sample
              </button>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button onClick={() => setShowCurlModal(false)} className="btn btn-secondary btn-sm">
                  Cancel
                </button>
                <button onClick={handleImportCurlIntoTab} className="btn btn-primary btn-sm">
                  Import into Request Tab
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save to Collection Modal */}
      {showSaveModal && (
        <div className="modal-overlay">
          <div className="glass-panel" style={{ width: '100%', maxWidth: '480px', padding: '24px' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '14px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 800 }}>
                {currentTab.endpointId && !saveAsNewMode ? 'Update Collection Request' : 'Save Request to Collection'}
              </h2>
              <button onClick={() => setShowSaveModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                  Endpoint Name
                </label>
                <input
                  className="form-input"
                  style={{ marginTop: '4px' }}
                  value={currentTab.name}
                  onChange={(e) => updateCurrentTab({ name: e.target.value })}
                />
              </div>

              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                  Target Collection
                </label>
                <select
                  className="form-select"
                  style={{ width: '100%', marginTop: '4px' }}
                  value={targetCollectionId}
                  onChange={(e) => {
                    setTargetCollectionId(e.target.value);
                    setTargetFolderId('');
                  }}
                >
                  {collections.length === 0 && <option value="">No collections available</option>}
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.requests?.length || 0} endpoints)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>
                  Target Folder (Optional)
                </label>
                <select
                  className="form-select"
                  style={{ width: '100%', marginTop: '4px' }}
                  value={targetFolderId}
                  onChange={(e) => setTargetFolderId(e.target.value)}
                >
                  <option value="">(Root / Ungrouped)</option>
                  {availableFolders.map((f: any) => (
                    <option key={f.id} value={f.id}>
                      📁 {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
                <button onClick={() => setShowSaveModal(false)} className="btn btn-secondary">
                  Cancel
                </button>
                <button onClick={handleSaveModalSubmit} disabled={saving} className="btn btn-primary">
                  <Save size={14} /> {saving ? 'Saving...' : 'Save Endpoint'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ApiTestingPage() {
  return (
    <Suspense fallback={<div style={{ padding: '32px', color: '#94a3b8' }}>Loading API Tester Studio...</div>}>
      <ApiTestingContent />
    </Suspense>
  );
}
