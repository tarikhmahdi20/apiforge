'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  FileCode,
  Play,
  AlertTriangle,
  CheckCircle2,
  Save,
  RefreshCw,
  Globe,
} from 'lucide-react';
import { parseCurlCommand } from '@/lib/curl-parser';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import CodeEditor from '@/components/CodeEditor';
import JsonDiffViewer from '@/components/JsonDiffViewer';
import CurlRequestEditorModal, { EditableEndpointModel } from '@/components/CurlRequestEditorModal';

export default function CurlMatcherPage() {
  const { toast } = useToast();
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const getActiveVariablesMap = useAppStore((s) => s.getActiveVariablesMap);
  const settings = useAppStore((s) => s.settings);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);

  const [curlA, setCurlA] = useState(
    `curl --location --request GET 'https://jsonplaceholder.typicode.com/users/1' \\\n  --header 'Accept: application/json' \\\n  --header 'X-Client-Version: 1.0'`
  );
  const [curlB, setCurlB] = useState(
    `curl --location --request GET 'https://jsonplaceholder.typicode.com/users/2' \\\n  --header 'Accept: application/json' \\\n  --header 'X-Client-Version: 2.0'`
  );

  const [executeLive, setExecuteLive] = useState(true);
  const [envId, setEnvId] = useState<string>('');
  const [mode, setMode] = useState<'EXACT' | 'STRUCTURAL' | 'FLEXIBLE'>('EXACT');
  const [loading, setLoading] = useState(false);
  const [matchResult, setMatchResult] = useState<any>(null);

  const [collections, setCollections] = useState<any[]>([]);
  const [saveEndpointModal, setSaveEndpointModal] = useState<EditableEndpointModel | null>(null);

  useEffect(() => {
    if (activeEnvironmentId && !envId) setEnvId(activeEnvironmentId);
  }, [activeEnvironmentId, envId]);

  const fetchCollections = useCallback(async () => {
    try {
      const ws = encodeURIComponent(activeWorkspaceId || 'default-workspace-id');
      const res = await fetch(`/api/collections?workspaceId=${ws}`);
      const data = await res.json();
      if (Array.isArray(data)) setCollections(data);
    } catch {}
  }, [activeWorkspaceId]);

  useEffect(() => {
    fetchCollections();
  }, [fetchCollections, collectionsRefreshTick]);

  const activeVariables = getActiveVariablesMap();

  const handleSaveCurlToCollection = (rawCurl: string, label: string) => {
    const parsed = parseCurlCommand(rawCurl);
    if (!parsed.url) {
      toast.warning('Invalid cURL', `Could not detect a valid URL in ${label}.`);
      return;
    }
    setSaveEndpointModal({
      id: undefined,
      collectionId: collections[0]?.id || '',
      folderId: null,
      name: parsed.name || `${parsed.method} ${parsed.url}`,
      method: parsed.method,
      url: parsed.url,
      headers: parsed.headers,
      queryParams: parsed.queryParams,
      bodyType: parsed.bodyType,
      body: parsed.body,
      auth: parsed.auth || { type: 'none' },
      preScript: '',
      postScript: '',
      assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
    });
  };

  const handleMatch = async () => {
    if (!curlA.trim() || !curlB.trim()) {
      toast.warning('Both cURLs Required', 'Paste both Baseline cURL A and Target cURL B.');
      return;
    }

    setLoading(true);
    setMatchResult(null);
    try {
      const res = await fetch('/api/curl-matcher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: activeWorkspaceId,
          curlA,
          curlB,
          execute: executeLive,
          environmentId: envId || undefined,
          mode,
          allowSelfSignedSsl: settings.allowSelfSignedSsl,
          timeoutMs: settings.defaultTimeoutMs,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'cURL comparison failed');
      setMatchResult(data);
      toast.success(
        executeLive ? 'Live cURL Execution & Diff Complete!' : 'Static cURL Analysis Complete!'
      );
    } catch (err: any) {
      toast.error('cURL Matcher Error', err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FileCode size={22} color="var(--accent)" /> Ad-Hoc cURL Matcher &amp; Live Response Differ
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Compare two raw cURL commands side-by-side — analyze flags/headers/payloads, execute both live in parallel, or save either cURL directly into a Collection
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={executeLive}
              onChange={(e) => setExecuteLive(e.target.checked)}
            />
            Execute Both cURLs Live &amp; Diff Responses
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Globe size={14} color="var(--info)" />
            <select
              className="form-select"
              style={{ minWidth: '165px' }}
              value={envId}
              onChange={(e) => setEnvId(e.target.value)}
            >
              <option value="">No Environment</option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                </option>
              ))}
            </select>
          </div>

          <select
            className="form-select"
            value={mode}
            onChange={(e) => setMode(e.target.value as any)}
          >
            <option value="EXACT">EXACT Diff</option>
            <option value="STRUCTURAL">STRUCTURAL Diff</option>
            <option value="FLEXIBLE">FLEXIBLE Diff</option>
          </select>
        </div>
      </div>

      {/* Side-by-Side Editable cURL Editors + Save to Collection Buttons */}
      <div className="grid-cols-2">
        <div className="glass-card space-y-3">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--info)' }}>
              🏛️ cURL Command A (Baseline)
            </span>
            <button
              type="button"
              onClick={() => handleSaveCurlToCollection(curlA, 'cURL A')}
              className="btn btn-secondary btn-sm"
            >
              <Save size={12} color="var(--info)" /> Save cURL A to Collection
            </button>
          </div>
          <CodeEditor
            value={curlA}
            onChange={setCurlA}
            language="shell"
            label="BASELINE CURL A"
            minHeight="190px"
            variables={activeVariables}
          />
        </div>

        <div className="glass-card space-y-3">
          <div className="flex items-center justify-between">
            <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--success)' }}>
              🚀 cURL Command B (Target)
            </span>
            <button
              type="button"
              onClick={() => handleSaveCurlToCollection(curlB, 'cURL B')}
              className="btn btn-secondary btn-sm"
            >
              <Save size={12} color="var(--success)" /> Save cURL B to Collection
            </button>
          </div>
          <CodeEditor
            value={curlB}
            onChange={setCurlB}
            language="shell"
            label="TARGET CURL B"
            minHeight="190px"
            variables={activeVariables}
          />
        </div>
      </div>

      {/* Execute & Compare Action Button */}
      <button
        type="button"
        onClick={handleMatch}
        disabled={loading}
        className="btn btn-primary"
        style={{ width: '100%', padding: '13px', fontSize: '14px', fontWeight: 800, justifyContent: 'center' }}
      >
        {loading ? <RefreshCw size={16} className="animate-spin" /> : <Play size={16} />}
        {loading
          ? executeLive
            ? 'Dispatching Parallel HTTP Requests & Diffing Responses...'
            : 'Parsing & Comparing cURL Definitions...'
          : executeLive
          ? 'Execute Both cURLs Live & Compare Responses'
          : 'Compare Static cURL Structure & Parameters'}
      </button>

      {/* Results View */}
      {matchResult && (
        <div className="space-y-6">
          {/* Live HTTP Response Diff */}
          {matchResult.responseA && matchResult.responseB && (
            <div className="glass-card space-y-4">
              <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '10px' }}>
                <h2 style={{ fontSize: '16px', fontWeight: 800 }}>
                  Live HTTP Response Parity ({matchResult.responseComparison?.matchPercentage ?? 100}% Match)
                </h2>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <span className="badge badge-get">
                    Baseline A: HTTP {matchResult.responseA.statusCode} ({matchResult.responseA.responseTime}ms)
                  </span>
                  <span className="badge badge-post">
                    Target B: HTTP {matchResult.responseB.statusCode} ({matchResult.responseB.responseTime}ms)
                  </span>
                </div>
              </div>

              <JsonDiffViewer
                baseline={matchResult.responseA.body}
                target={matchResult.responseB.body}
                baselineTitle={`cURL A Response (HTTP ${matchResult.responseA.statusCode})`}
                targetTitle={`cURL B Response (HTTP ${matchResult.responseB.statusCode})`}
                maxHeight="420px"
              />
            </div>
          )}

          {/* Static Request Structure Diffs */}
          <div className="glass-card space-y-3">
            <h3 style={{ fontSize: '15px', fontWeight: 800 }}>
              Static Request Parameter &amp; Header Differences ({matchResult.requestDiffs?.length || 0})
            </h3>
            {(matchResult.requestDiffs || []).length === 0 ? (
              <div
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  background: 'rgba(16, 185, 129, 0.12)',
                  color: 'var(--success)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12.5px',
                }}
              >
                <CheckCircle2 size={16} /> Both cURL commands have identical method, URL, headers, and body!
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {matchResult.requestDiffs.map((diff: any, idx: number) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: 'rgba(245, 158, 11, 0.1)',
                      border: '1px solid rgba(245, 158, 11, 0.25)',
                      color: 'var(--warning)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '12px',
                    }}
                  >
                    <span className="font-mono" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <AlertTriangle size={14} /> {diff.message}
                    </span>
                    <span className="badge badge-changed">{diff.type}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Save cURL to Collection Modal */}
      <CurlRequestEditorModal
        isOpen={Boolean(saveEndpointModal)}
        onClose={() => setSaveEndpointModal(null)}
        endpoint={saveEndpointModal}
        collections={collections}
        initialMode="curl"
      />
    </div>
  );
}
