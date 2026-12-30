'use client';

import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  PlaySquare,
  Play,
  Square,
  CheckCircle2,
  XCircle,
  Clock,
  Download,
  Key,
  ChevronDown,
  ChevronRight,
  FileCode,
  FileSpreadsheet,
  FileText,
  Plus,
  Trash2,
  Upload,
  Database,
  RefreshCw,
  Terminal,
  ExternalLink,
  X,
} from 'lucide-react';
import {
  ReportData,
  exportAsHTML,
  exportAsCSV,
  exportAsJSON,
  exportAsJUnitXML,
  exportAsExcelXLSX,
  exportAsPDF,
  openInteractiveParityReport,
} from '@/lib/report-downloader';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import { api, streamApi, withConfirmation } from '@/lib/client-api';
import CodeEditor from '@/components/CodeEditor';
import CurlRequestEditorModal, { EditableEndpointModel } from '@/components/CurlRequestEditorModal';

function CollectionRunnerInner() {
  const searchParams = useSearchParams();
  const { toast, confirm } = useToast();

  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const setActiveEnvironmentId = useAppStore((s) => s.setActiveEnvironmentId);
  const settings = useAppStore((s) => s.settings);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);

  const [collections, setCollections] = useState<any[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState('');

  const [iterations, setIterations] = useState(1);
  const [delayMs, setDelayMs] = useState(0);
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [specs, setSpecs] = useState<Array<{ id: string; name: string; version: string }>>([]);
  const [contractSpecId, setContractSpecId] = useState('');

  // Clean, client-agnostic overrides (empty by default)
  const [masterToken, setMasterToken] = useState('');
  const [overrideUrlTokens, setOverrideUrlTokens] = useState(true);
  const [overrideAuthHeaders, setOverrideAuthHeaders] = useState(true);
  const [initialVars, setInitialVars] = useState<Array<{ key: string; value: string }>>([]);
  const [globalHeaders, setGlobalHeaders] = useState<
    Array<{ key: string; value: string; enabled: boolean }>
  >([]);
  const [showAdvancedOverrides, setShowAdvancedOverrides] = useState(false);

  // Data-Driven CSV / Excel / JSON Dataset State
  const [datasetRows, setDatasetRows] = useState<Array<Record<string, any>>>([]);
  const [datasetFileName, setDatasetFileName] = useState<string>('');

  // Live SSE Streaming State
  const abortRef = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{
    stepNumber: number;
    totalPlannedSteps: number;
    currentLabel: string;
    passedCount: number;
    failedCount: number;
  }>({
    stepNumber: 0,
    totalPlannedSteps: 0,
    currentLabel: '',
    passedCount: 0,
    failedCount: 0,
  });

  const [streamedResults, setStreamedResults] = useState<any[]>([]);
  const [completedRun, setCompletedRun] = useState<any>(null);
  const [vault, setVault] = useState<Record<string, string>>({});
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({});

  // Editable cURL Modal
  const [editorEndpoint, setEditorEndpoint] = useState<EditableEndpointModel | null>(null);

  const fetchCollections = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/collections?workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`
      );
      const data = await res.json();
      if (Array.isArray(data)) {
        setCollections(data);
        const queryColId = searchParams.get('collectionId');
        setSelectedCollectionId((prev) => {
          if (queryColId && data.some((c) => c.id === queryColId)) return queryColId;
          if (prev && data.some((c) => c.id === prev)) return prev;
          return data[0]?.id || '';
        });
      }
    } catch {}
  }, [activeWorkspaceId, searchParams]);

  useEffect(() => {
    fetchCollections();
  }, [fetchCollections, collectionsRefreshTick]);

  useEffect(() => {
    setContractSpecId('');
    api(`/api/specs?workspaceId=${encodeURIComponent(activeWorkspaceId)}`).then(setSpecs).catch(() => setSpecs([]));
  }, [activeWorkspaceId]);

  const selectedCollection = collections.find((c) => c.id === selectedCollectionId);
  const availableFolders = selectedCollection?.folders || [];

  // Data-Driven File Parser (.csv, .xlsx, .xls, .json)
  const handleDatasetUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase();

    if (ext === 'csv') {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          const rows = Array.isArray(results.data) ? (results.data as any[]) : [];
          setDatasetRows(rows);
          setDatasetFileName(file.name);
          toast.success('CSV Dataset Loaded', `${rows.length} data rows ready for iteration.`);
        },
        error: (err) => toast.error('CSV Parse Error', err.message),
      });
    } else if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = new Uint8Array(ev.target?.result as ArrayBuffer);
          const wb = XLSX.read(data, { type: 'array' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet);
          setDatasetRows(rows);
          setDatasetFileName(file.name);
          toast.success('Excel Dataset Loaded', `${rows.length} rows parsed from ${wb.SheetNames[0]}.`);
        } catch (err: any) {
          toast.error('Excel Parse Error', err.message);
        }
      };
      reader.readAsArrayBuffer(file);
    } else if (ext === 'json') {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.target?.result || '[]'));
          if (!Array.isArray(parsed)) throw new Error('JSON dataset must be an array of objects');
          setDatasetRows(parsed);
          setDatasetFileName(file.name);
          toast.success('JSON Dataset Loaded', `${parsed.length} rows ready.`);
        } catch (err: any) {
          toast.error('JSON Parse Error', err.message);
        }
      };
      reader.readAsText(file);
    } else {
      toast.warning('Unsupported File', 'Upload a .csv, .xlsx, or .json array file.');
    }
  };

  // Start Real-Time SSE Streaming Collection Run
  const handleStartStreamRun = async () => {
    if (!selectedCollectionId) {
      toast.warning('No Collection Selected', 'Select or import an API collection first.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setStreamedResults([]);
    setCompletedRun(null);
    setVault({});
    setExpandedRows({});
    setProgress({
      stepNumber: 0,
      totalPlannedSteps: 0,
      currentLabel: 'Initializing runner...',
      passedCount: 0,
      failedCount: 0,
    });

    const initialVarMap: Record<string, string> = {};
    initialVars.forEach((v) => {
      if (v.key.trim()) initialVarMap[v.key.trim()] = v.value;
    });

    try {
      const runOptions = {
          workspaceId: activeWorkspaceId,
          collectionId: selectedCollectionId,
          folderId: selectedFolderId || undefined,
          environmentId: activeEnvironmentId || undefined,
          iterations,
          datasetRows: datasetRows.length > 0 ? datasetRows : undefined,
          delayMs,
          stopOnFailure,
          initialVariables: initialVarMap,
          globalHeaders: globalHeaders.filter((h) => h.enabled && h.key.trim()),
          overrideEndpointHeaders: true,
          forceToken: masterToken.trim(),
          overrideUrlTokens,
          overrideAuthHeaders,
          allowSelfSignedSsl: settings.allowSelfSignedSsl,
          timeoutMs: settings.defaultTimeoutMs,
          blockDestructive: settings.prodProtection && settings.blockDestructive,
          contractSpecId: contractSpecId || undefined,
      };
      await withConfirmation(confirm, async (flags) => {
        await streamApi('/api/runner/stream', { ...runOptions, ...flags }, (eventName, payload) => {
            if (eventName === 'init') {
              setProgress((prev) => ({
                ...prev,
                totalPlannedSteps: payload.totalPlannedSteps || 0,
              }));
            } else if (eventName === 'step_start') {
              setProgress((prev) => ({
                ...prev,
                stepNumber: payload.stepNumber,
                totalPlannedSteps: payload.totalPlannedSteps,
                currentLabel: `${payload.method} ${payload.requestName}`,
              }));
            } else if (eventName === 'step_result') {
              setProgress((prev) => ({
                ...prev,
                stepNumber: payload.stepNumber,
                passedCount: payload.passedCount,
                failedCount: payload.failedCount,
              }));
              setStreamedResults((prev) => [...prev, payload.result]);
              if (payload.vault) setVault(payload.vault);
            } else if (eventName === 'done') {
              setCompletedRun(payload.testRun);
              if (payload.vault) setVault(payload.vault);
              toast.success(
                'Collection Run Completed!',
                `${payload.testRun?.passedTests || 0}/${payload.testRun?.totalTests || 0} steps passed (${payload.testRun?.passRate || 0}%)`
              );
            } else if (eventName === 'error') {
              toast.error('Runner Error', payload.error || 'Execution error');
            }
        }, controller.signal);
        return true;
      });
    } catch (err: any) {
      if (err.name === 'AbortError') {
        toast.info('Run Stopped', 'Collection execution aborted by user.');
      } else {
        toast.error('Execution Error', err.message);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleStopRun = () => {
    abortRef.current?.abort();
  };

  const openStepEndpointEditor = (apiRequestId?: string) => {
    if (!apiRequestId || !selectedCollection) return;
    const found = (selectedCollection.requests || []).find((r: any) => r.id === apiRequestId);
    if (!found) return;
    setEditorEndpoint({
      id: found.id,
      collectionId: selectedCollection.id,
      folderId: found.folderId || null,
      name: found.name,
      method: found.method,
      url: found.url,
      headers: Array.isArray(found.headers) ? found.headers : [],
      queryParams: Array.isArray(found.queryParams) ? found.queryParams : [],
      bodyType: found.bodyType || 'none',
      body: found.body || '',
      auth: found.auth || { type: 'none' },
      preScript: found.preScript || '',
      postScript: found.postScript || '',
      assertions: Array.isArray(found.assertions) ? found.assertions : [],
    });
  };

  const buildReport = (): ReportData => {
    const itemsList = completedRun?.results || streamedResults;
    const total = itemsList.length;
    const passed = itemsList.filter((r: any) => r.status === 'PASSED').length;
    const failed = itemsList.filter((r: any) => r.status === 'FAILED').length;

    return {
      title: completedRun?.name || `Collection Run: ${selectedCollection?.name || 'APIForge'}`,
      subtitle: datasetFileName
        ? `Data-Driven Run (${datasetFileName}, ${datasetRows.length} rows)`
        : `Iterations: ${iterations} • Delay: ${delayMs}ms`,
      type: 'COLLECTION',
      generatedAt: new Date().toLocaleString(),
      targetName: selectedCollection?.name || 'Collection',
      summary: {
        total,
        passedOrMatched: passed,
        failedOrChanged: failed,
        rate: total > 0 ? Math.round((passed / total) * 100) : 0,
        totalDurationMs: completedRun?.durationMs,
      },
      items: itemsList.map((r: any, idx: number) => ({
        index: idx + 1,
        name: r.requestName,
        folder: r.folderName || r.requestData?.folder || 'Ungrouped',
        method: r.method,
        url: r.url,
        status: r.status,
        verdict: r.status,
        statusCode: r.statusCode,
        newStatus: r.statusCode,
        responseTime: r.responseTime,
        targetCurl: r.requestData?.curl,
        targetResponse: r.responseData?.body,
        assertions: r.assertions || [],
        error: r.error,
      })),
    };
  };

  const pct =
    progress.totalPlannedSteps > 0
      ? Math.min(100, Math.round((progress.stepNumber / progress.totalPlannedSteps) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <PlaySquare size={22} color="var(--success)" /> Streaming Collection &amp; Data-Driven Runner
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Execute sequential API workflows with real-time SSE streaming, automatic token chaining, and CSV/Excel dataset iterations
          </p>
        </div>

        <button type="button" onClick={() => openImportModal(null)} className="btn btn-secondary">
          <Upload size={14} color="var(--info)" /> Import Collection
        </button>
      </div>

      {/* Runner Configuration Panel */}
      <div className="glass-card space-y-5">
        <div className="grid-cols-3">
          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Collection
            </label>
            <select
              className="form-select"
              style={{ width: '100%', marginTop: '4px' }}
              value={selectedCollectionId}
              onChange={(e) => {
                setSelectedCollectionId(e.target.value);
                setSelectedFolderId('');
              }}
            >
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.requests?.length || 0} endpoints)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Folder Scope
            </label>
            <select
              className="form-select"
              style={{ width: '100%', marginTop: '4px' }}
              value={selectedFolderId}
              onChange={(e) => setSelectedFolderId(e.target.value)}
            >
              <option value="">All Folders ({selectedCollection?.requests?.length || 0} endpoints)</option>
              {availableFolders.map((f: any) => (
                <option key={f.id} value={f.id}>
                  📁 {f.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Active Environment
            </label>
            <select
              className="form-select"
              style={{ width: '100%', marginTop: '4px' }}
              value={activeEnvironmentId || ''}
              onChange={(e) => setActiveEnvironmentId(e.target.value || null)}
            >
              <option value="">No Active Environment</option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.isProduction ? '🛡️ ' : '🟢 '}
                  {env.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Execution Parameters + Data-Driven Dataset Upload */}
        <div className="grid-cols-4">
          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Iterations {datasetRows.length > 0 && '(Overridden by Dataset)'}
            </label>
            <input
              type="number"
              min={1}
              max={100}
              disabled={datasetRows.length > 0}
              className="form-input"
              style={{ marginTop: '4px' }}
              value={datasetRows.length > 0 ? datasetRows.length : iterations}
              onChange={(e) => setIterations(Math.max(1, Number(e.target.value) || 1))}
            />
          </div>

          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Delay Between Steps (ms)
            </label>
            <input
              type="number"
              min={0}
              step={100}
              className="form-input"
              style={{ marginTop: '4px' }}
              value={delayMs}
              onChange={(e) => setDelayMs(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>

          <div style={{ gridColumn: 'span 2' }}>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Data-Driven Dataset (.csv, .xlsx, .json)
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
              <label className="btn btn-secondary" style={{ cursor: 'pointer', flex: 1, justifyContent: 'center' }}>
                <Database size={14} color="var(--info)" />
                {datasetFileName
                  ? `${datasetFileName} (${datasetRows.length} rows)`
                  : 'Upload CSV / Excel / JSON Data File'}
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,.json"
                  onChange={handleDatasetUpload}
                  style={{ display: 'none' }}
                />
              </label>
              {datasetRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDatasetRows([]);
                    setDatasetFileName('');
                  }}
                  className="btn btn-danger btn-sm"
                  title="Clear Dataset"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        {specs.length > 0 && (
          <label className="field" style={{ maxWidth: 420 }}>Check responses against an API contract
            <select className="form-select" value={contractSpecId} onChange={(e) => setContractSpecId(e.target.value)}>
              <option value="">No contract check</option>
              {specs.map((s) => <option key={s.id} value={s.id}>{s.name} {s.version}</option>)}
            </select>
          </label>
        )}

        {datasetRows.length > 0 && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              background: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              fontSize: '11.5px',
              color: 'var(--info)',
            }}
          >
            <strong>Dataset Columns Mapped to Variables:</strong>{' '}
            {Object.keys(datasetRows[0] || {})
              .map((k) => `{{${k}}}`)
              .join(', ')}
          </div>
        )}

        {/* Token Override & Optional Runtime Variables */}
        <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: '280px', flex: 1 }}>
              <Key size={14} color="var(--warning)" />
              <input
                type="text"
                className="form-input font-mono"
                placeholder="Optional Master Bearer Token Override..."
                value={masterToken}
                onChange={(e) => setMasterToken(e.target.value)}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={stopOnFailure}
                onChange={(e) => setStopOnFailure(e.target.checked)}
              />
              Stop on First Failure
            </label>

            <button
              type="button"
              onClick={() => setShowAdvancedOverrides(!showAdvancedOverrides)}
              className="btn btn-secondary btn-sm"
            >
              Runtime Vars &amp; Headers ({initialVars.length + globalHeaders.length})
            </button>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            {running ? (
              <button type="button" onClick={handleStopRun} className="btn btn-danger">
                <Square size={14} /> Stop Execution
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartStreamRun}
                disabled={!selectedCollectionId}
                className="btn btn-primary"
                style={{ padding: '10px 24px', fontWeight: 800 }}
              >
                <Play size={15} /> Start Streaming Run
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Runtime Variables & Global Headers */}
        {showAdvancedOverrides && (
          <div className="grid-cols-2" style={{ paddingTop: '10px', borderTop: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div className="flex items-center justify-between">
                <span style={{ fontSize: '12px', fontWeight: 700 }}>Initial Runtime Variables</span>
                <button
                  type="button"
                  onClick={() => setInitialVars([...initialVars, { key: '', value: '' }])}
                  className="btn btn-secondary btn-sm"
                >
                  <Plus size={12} /> Add Variable
                </button>
              </div>
              {initialVars.map((v, idx) => (
                <div key={idx} style={{ display: 'flex', gap: '6px' }}>
                  <input
                    className="form-input font-mono"
                    placeholder="Variable key"
                    value={v.key}
                    onChange={(e) => {
                      const copy = [...initialVars];
                      copy[idx].key = e.target.value;
                      setInitialVars(copy);
                    }}
                  />
                  <input
                    className="form-input font-mono"
                    placeholder="Initial value"
                    value={v.value}
                    onChange={(e) => {
                      const copy = [...initialVars];
                      copy[idx].value = e.target.value;
                      setInitialVars(copy);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setInitialVars(initialVars.filter((_, i) => i !== idx))}
                    className="btn btn-danger btn-sm"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div className="flex items-center justify-between">
                <span style={{ fontSize: '12px', fontWeight: 700 }}>Global Collection Headers</span>
                <button
                  type="button"
                  onClick={() => setGlobalHeaders([...globalHeaders, { key: '', value: '', enabled: true }])}
                  className="btn btn-secondary btn-sm"
                >
                  <Plus size={12} /> Add Header
                </button>
              </div>
              {globalHeaders.map((gh, idx) => (
                <div key={idx} style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={gh.enabled}
                    onChange={(e) => {
                      const copy = [...globalHeaders];
                      copy[idx].enabled = e.target.checked;
                      setGlobalHeaders(copy);
                    }}
                  />
                  <input
                    className="form-input font-mono"
                    placeholder="Header name"
                    value={gh.key}
                    onChange={(e) => {
                      const copy = [...globalHeaders];
                      copy[idx].key = e.target.value;
                      setGlobalHeaders(copy);
                    }}
                  />
                  <input
                    className="form-input font-mono"
                    placeholder="Header value"
                    value={gh.value}
                    onChange={(e) => {
                      const copy = [...globalHeaders];
                      copy[idx].value = e.target.value;
                      setGlobalHeaders(copy);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setGlobalHeaders(globalHeaders.filter((_, i) => i !== idx))}
                    className="btn btn-danger btn-sm"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Live Streaming Progress & Results */}
      {(running || streamedResults.length > 0) && (
        <div className="glass-card space-y-4">
          {/* Progress Bar Header */}
          <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                {running && <RefreshCw size={15} color="var(--info)" className="animate-spin" />}
                <h2 style={{ fontSize: '16px', fontWeight: 800 }}>
                  {running
                    ? `Streaming Step ${progress.stepNumber} of ${progress.totalPlannedSteps}: ${progress.currentLabel}`
                    : completedRun?.name || 'Execution Results'}
                </h2>
              </div>
              <div style={{ display: 'flex', gap: '14px', fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                <span style={{ color: 'var(--success)', fontWeight: 700 }}>
                  ✓ {progress.passedCount} Passed
                </span>
                <span style={{ color: 'var(--danger)', fontWeight: 700 }}>
                  ✕ {progress.failedCount} Failed
                </span>
                <span>Progress: {pct}%</span>
              </div>
            </div>

            {!running && streamedResults.length > 0 && (
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => openInteractiveParityReport(buildReport(), settings.maskSecretsInReports)}
                  className="btn btn-primary btn-sm"
                >
                  <ExternalLink size={12} /> Interactive HTML
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportAsExcelXLSX(`runner_report_${Date.now()}`, buildReport(), settings.maskSecretsInReports)
                  }
                  className="btn btn-secondary btn-sm"
                >
                  <FileSpreadsheet size={12} color="var(--success)" /> .XLSX
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportAsPDF(`runner_report_${Date.now()}`, buildReport(), settings.maskSecretsInReports)
                  }
                  className="btn btn-secondary btn-sm"
                >
                  <FileText size={12} color="var(--danger)" /> .PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportAsHTML(`runner_report_${Date.now()}`, buildReport(), settings.maskSecretsInReports)
                  }
                  className="btn btn-secondary btn-sm"
                >
                  <FileCode size={12} /> .HTML
                </button>
                <button
                  type="button"
                  onClick={() => exportAsCSV(`runner_report_${Date.now()}`, buildReport())}
                  className="btn btn-secondary btn-sm"
                >
                  .CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const rpt = buildReport();
                    exportAsJUnitXML(`runner_junit_${Date.now()}`, rpt.title, rpt.items);
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  JUnit .XML
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportAsJSON(`runner_report_${Date.now()}`, buildReport(), settings.maskSecretsInReports)
                  }
                  className="btn btn-secondary btn-sm"
                >
                  <Download size={12} /> .JSON
                </button>
                {completedRun?.id && (
                  <Link
                    href={`/reports?runId=${completedRun.id}`}
                    className="btn btn-secondary btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    Reports Hub →
                  </Link>
                )}
              </div>
            )}
          </div>

          {/* Progress Track */}
          <div style={{ height: '8px', borderRadius: '999px', background: 'var(--border-color)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                background: progress.failedCount > 0 ? 'linear-gradient(90deg, #10b981, #f59e0b)' : '#10b981',
                transition: 'width 0.25s ease',
              }}
            />
          </div>

          {/* Runtime Variable Vault Snapshot */}
          {Object.keys(vault).length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--code-bg)',
                border: '1px solid var(--border-color)',
                display: 'flex',
                gap: '8px',
                flexWrap: 'wrap',
                alignItems: 'center',
              }}
            >
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--accent)' }}>
                ⚡ Live Variable Vault:
              </span>
              {Object.entries(vault)
                .slice(0, 12)
                .map(([k, v]) => (
                  <span
                    key={k}
                    className="font-mono"
                    style={{
                      fontSize: '10.5px',
                      padding: '2px 7px',
                      borderRadius: '4px',
                      background: 'rgba(99, 102, 241, 0.14)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {k}={String(v).slice(0, 24)}
                    {String(v).length > 24 ? '…' : ''}
                  </span>
                ))}
            </div>
          )}

          {/* Streamed Step Cards */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {streamedResults.map((step, idx) => {
              const isOpen = !!expandedRows[idx];
              const passed = step.status === 'PASSED';
              return (
                <div
                  key={idx}
                  style={{
                    borderRadius: '10px',
                    background: 'var(--code-bg)',
                    border: isOpen ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    onClick={() => setExpandedRows((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                    style={{
                      padding: '10px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span style={{ fontSize: '11px', color: 'var(--text-dim)', fontWeight: 700 }}>
                        #{idx + 1}
                      </span>
                      <span className={`badge badge-${(step.method || 'GET').toLowerCase()}`}>
                        {step.method}
                      </span>
                      <span style={{ fontWeight: 700, fontSize: '13px' }}>{step.requestName}</span>
                      <span className="font-mono" style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
                        {step.url}
                      </span>
                    </div>

                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {step.apiRequestId && (
                        <button
                          type="button"
                          onClick={() => openStepEndpointEditor(step.apiRequestId)}
                          className="btn btn-secondary btn-sm"
                          title="Edit this endpoint's cURL and save back to collection"
                        >
                          <Terminal size={11} color="var(--accent)" /> Edit cURL
                        </button>
                      )}
                      <span style={{ fontSize: '11.5px', color: 'var(--warning)', fontFamily: 'monospace' }}>
                        <Clock size={11} style={{ display: 'inline', marginRight: 3 }} />
                        {step.responseTime}ms
                      </span>
                      <span className={`badge ${passed ? 'badge-passed' : 'badge-failed'}`}>
                        {passed ? <CheckCircle2 size={11} /> : <XCircle size={11} />} HTTP{' '}
                        {step.statusCode || 'ERR'} &bull; {step.status}
                      </span>
                    </div>
                  </div>

                  {isOpen && (
                    <div
                      style={{
                        padding: '12px 14px',
                        borderTop: '1px solid var(--border-color)',
                        background: 'var(--code-bg)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                      }}
                    >
                      {step.assertions?.map((a: any, i: number) => (
                        <div key={i} style={{ display: 'flex', gap: 7, fontSize: 12, overflowWrap: 'anywhere' }}>
                          {a.passed ? <CheckCircle2 size={14} color="var(--success)" style={{ flexShrink: 0 }} /> : <XCircle size={14} color="var(--danger)" style={{ flexShrink: 0 }} />}{a.message}
                        </div>
                      ))}
                      {step.requestData?.curl && (
                        <CodeEditor
                          value={step.requestData.curl}
                          readOnly
                          language="shell"
                          label="EXECUTED CURL"
                          minHeight="90px"
                          maxHeight="160px"
                        />
                      )}
                      <CodeEditor
                        value={
                          typeof step.responseData?.body === 'object'
                            ? JSON.stringify(step.responseData.body, null, 2)
                            : String(step.responseData?.body || step.error || '')
                        }
                        readOnly
                        language="json"
                        label={`RESPONSE PAYLOAD (HTTP ${step.statusCode})`}
                        minHeight="130px"
                        maxHeight="260px"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Editable Endpoint cURL Modal */}
      <CurlRequestEditorModal
        isOpen={Boolean(editorEndpoint)}
        onClose={() => setEditorEndpoint(null)}
        endpoint={editorEndpoint}
        collections={collections}
        initialMode="curl"
        onSaved={() => fetchCollections()}
      />
    </div>
  );
}

export default function CollectionRunnerPage() {
  return (
    <Suspense fallback={<div style={{ padding: '32px', color: 'var(--text-muted)' }}>Loading Streaming Runner...</div>}>
      <CollectionRunnerInner />
    </Suspense>
  );
}
