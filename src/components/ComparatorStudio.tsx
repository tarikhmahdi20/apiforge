'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  GitCompare,
  Play,
  Download,
  RefreshCw,
  Layers,
  Check,
  FileCode,
  Printer,
  FileSpreadsheet,
  FileText,
  ChevronDown,
  ChevronRight,
  Key,
  Globe,
  Plus,
  Trash2,
  ExternalLink,
  Copy,
  Search,
  Wand2,
  Upload,
  Terminal,
  Link2,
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
  openAndPrintParityReport,
} from '@/lib/report-downloader';
import {
  CollectionConfigStudio,
  ConfigItem,
  extractHeadersFromCollection,
  extractParamsFromCollection,
} from '@/app/api-comparator/CollectionConfigStudio';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import JsonDiffViewer from '@/components/JsonDiffViewer';
import CurlRequestEditorModal, { EditableEndpointModel } from '@/components/CurlRequestEditorModal';

interface CustomHeaderItem {
  key: string;
  value: string;
  description: string;
  scope: 'ALL' | 'LOCAL' | 'BASELINE' | 'TARGET';
  enabled: boolean;
}

interface TestCaseDefinition {
  id: string;
  name: string;
  badge: string;
  description: string;
  enabled: boolean;
  baselineTokenOverride?: string;
  targetTokenOverride?: string;
  paramOverrides?: Array<{ key: string; value: string; enabled: boolean }>;
  expectedVerdictHint?: string;
}

interface ComparatorStudioProps {
  initialMode?: 'single' | 'multicase';
}

export default function ComparatorStudio({ initialMode = 'single' }: ComparatorStudioProps) {
  const { toast } = useToast();
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const environments = useAppStore((s) => s.environments);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const settings = useAppStore((s) => s.settings);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);
  const triggerCollectionsRefresh = useAppStore((s) => s.triggerCollectionsRefresh);

  const [collections, setCollections] = useState<any[]>([]);
  const [temporaryCollection, setTemporaryCollection] = useState<any | null>(null);

  const [baselineId, setBaselineId] = useState('');
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [baselineEnvId, setBaselineEnvId] = useState<string>('');
  const [targetEnvId, setTargetEnvId] = useState<string>('');

  const [executionMode, setExecutionMode] = useState<'single' | 'multicase'>(initialMode);
  const [mode, setMode] = useState<'EXACT' | 'STRUCTURAL' | 'VALUE' | 'SCHEMA' | 'FLEXIBLE'>('EXACT');
  const [ignoredFields, setIgnoredFields] = useState(
    'timestamp, requestId, createdAt, updatedAt, token, access_token, correlation_id'
  );
  const [compareHeaders, setCompareHeaders] = useState(false);
  const [runLive, setRunLive] = useState(true);

  const [baselineToken, setBaselineToken] = useState('');
  const [targetToken, setTargetToken] = useState('');

  // Dual Collection Headers & Params Studio State
  const [baselineHeaders, setBaselineHeaders] = useState<ConfigItem[]>([]);
  const [baselineParams, setBaselineParams] = useState<ConfigItem[]>([]);
  const [baselineModified, setBaselineModified] = useState(false);

  const [targetHeadersMap, setTargetHeadersMap] = useState<Record<string, ConfigItem[]>>({});
  const [targetParamsMap, setTargetParamsMap] = useState<Record<string, ConfigItem[]>>({});
  const [targetModifiedMap, setTargetModifiedMap] = useState<Record<string, boolean>>({});

  // Scoped Gateway / Custom Headers (clean client-agnostic default: empty)
  const [customHeaders, setCustomHeaders] = useState<CustomHeaderItem[]>([]);
  const [showCustomHeaders, setShowCustomHeaders] = useState(false);

  // Manual Endpoint Mapping Overrides (baselineRequestId -> targetRequestId)
  const [manualMappings, setManualMappings] = useState<Record<string, string>>({});
  const [showMappingModal, setShowMappingModal] = useState(false);

  // Param Fixer & Auto-Sync Modal
  const [showParamFixerModal, setShowParamFixerModal] = useState(false);
  const [syncAnalyzing, setSyncAnalyzing] = useState(false);
  const [syncPreviewData, setSyncPreviewData] = useState<any>(null);
  const [newSyncedColName, setNewSyncedColName] = useState('');

  // Editable cURL & Request Modal (save back to collection from Comparator!)
  const [editorEndpoint, setEditorEndpoint] = useState<EditableEndpointModel | null>(null);

  // Single-Run Comparison State
  const [loading, setLoading] = useState(false);
  const [comparisonRun, setComparisonRun] = useState<any>(null);
  const [expandedDiffs, setExpandedDiffs] = useState<Record<number, boolean>>({});
  const [filterVerdict, setFilterVerdict] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Multi-Case Scenario Matrix State (100% client-agnostic scenarios)
  const [testCases, setTestCases] = useState<TestCaseDefinition[]>([
    {
      id: 'case-happy-path',
      name: 'Case 1: Standard Happy Path (200 OK)',
      badge: '200 OK',
      description: 'Valid credentials & parameters. Verifies response schema & payload parity.',
      enabled: true,
      expectedVerdictHint: 'EXACT MATCH or SEMANTIC MATCH',
    },
    {
      id: 'case-unauthenticated',
      name: 'Case 2: Missing / Empty Auth Token (401 Check)',
      badge: '401 Auth',
      description: 'Strips bearer tokens on both sides to verify consistent 401/403 security rejection.',
      enabled: true,
      baselineTokenOverride: '',
      targetTokenOverride: '',
      expectedVerdictHint: 'ERROR PARITY (401/403)',
    },
    {
      id: 'case-missing-params',
      name: 'Case 3: Missing Required Query Params (400 Check)',
      badge: '400 Validation',
      description: 'Disables common filter/pagination query params to verify validation error parity.',
      enabled: true,
      paramOverrides: [
        { key: 'id', value: '', enabled: false },
        { key: 'page', value: '', enabled: false },
      ],
      expectedVerdictHint: 'Validation / Error Parity',
    },
    {
      id: 'case-boundary-values',
      name: 'Case 4: Boundary Input Parameter Check',
      badge: 'Boundary',
      description: 'Supplies boundary limit=0 / invalid IDs to verify graceful edge-case parity.',
      enabled: false,
      paramOverrides: [{ key: 'limit', value: '0', enabled: true }],
      expectedVerdictHint: 'Boundary Handling Parity',
    },
  ]);
  const [isMultiCaseRunning, setIsMultiCaseRunning] = useState(false);
  const [multiCaseProgress, setMultiCaseProgress] = useState({ current: 0, total: 0, label: '' });
  const [multiCaseResults, setMultiCaseResults] = useState<Record<string, any>>({});

  const allAvailableCollections = useMemo(() => {
    return temporaryCollection ? [...collections, temporaryCollection] : collections;
  }, [collections, temporaryCollection]);

  const fetchCollections = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/collections?workspaceId=${encodeURIComponent(activeWorkspaceId || 'default-workspace-id')}`
      );
      const data = await res.json();
      if (Array.isArray(data)) {
        setCollections(data);
        setBaselineId((prev) => {
          if (prev && data.some((c) => c.id === prev)) return prev;
          return data[0]?.id || '';
        });
        setTargetIds((prev) => {
          const valid = prev.filter((id) => data.some((c) => c.id === id) || id.startsWith('temp-fixed-'));
          if (valid.length > 0) return valid;
          if (data.length > 1) return [data[1].id];
          if (data.length === 1) return [data[0].id];
          return [];
        });
      }
    } catch {}
  }, [activeWorkspaceId]);

  useEffect(() => {
    fetchCollections();
  }, [fetchCollections, collectionsRefreshTick]);

  useEffect(() => {
    if (activeEnvironmentId && !baselineEnvId && !targetEnvId) {
      setBaselineEnvId(activeEnvironmentId);
      setTargetEnvId(activeEnvironmentId);
    }
  }, [activeEnvironmentId, baselineEnvId, targetEnvId]);

  // Sync Baseline studio headers & params when baseline collection changes
  useEffect(() => {
    if (!baselineId || allAvailableCollections.length === 0) return;
    const col = allAvailableCollections.find((c) => c.id === baselineId);
    if (col) {
      setBaselineHeaders(extractHeadersFromCollection(col));
      setBaselineParams(extractParamsFromCollection(col));
      setBaselineModified(false);
    }
  }, [baselineId, allAvailableCollections]);

  // Sync Target studio headers & params when target collections change
  useEffect(() => {
    if (allAvailableCollections.length === 0 || targetIds.length === 0) return;
    targetIds.forEach((tId) => {
      const col = allAvailableCollections.find((c) => c.id === tId);
      if (col) {
        setTargetHeadersMap((prev) =>
          prev[tId] ? prev : { ...prev, [tId]: extractHeadersFromCollection(col) }
        );
        setTargetParamsMap((prev) =>
          prev[tId] ? prev : { ...prev, [tId]: extractParamsFromCollection(col) }
        );
      }
    });
  }, [targetIds, allAvailableCollections]);

  const toggleTargetSelection = (id: string) => {
    setTargetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // Open Editable cURL Modal for any Baseline or Target endpoint
  const handleOpenEndpointEditor = (ep: any, colId: string) => {
    if (!ep) return;
    setEditorEndpoint({
      id: ep.id,
      collectionId: colId,
      folderId: ep.folderId || null,
      name: ep.name || 'Endpoint',
      method: ep.method || 'GET',
      url: ep.url || '',
      headers: Array.isArray(ep.headers) ? ep.headers : [],
      queryParams: Array.isArray(ep.queryParams) ? ep.queryParams : [],
      bodyType: ep.bodyType || 'none',
      body: typeof ep.body === 'string' ? ep.body : JSON.stringify(ep.body ?? '', null, 2),
      auth: ep.auth || { type: 'none' },
      preScript: ep.preScript || '',
      postScript: ep.postScript || '',
      assertions: Array.isArray(ep.assertions) ? ep.assertions : [],
    });
  };

  const openEditorByRequestId = (requestId: string | null | undefined, fallbackColId?: string) => {
    if (!requestId) return;
    for (const col of collections) {
      const found = (col.requests || []).find((r: any) => r.id === requestId);
      if (found) {
        handleOpenEndpointEditor(found, col.id);
        return;
      }
    }
    if (fallbackColId) {
      toast.info('Temporary Endpoint', 'Save the synced collection first to edit its persisted DB endpoints.');
    }
  };

  // Build Comparator Payload
  const buildComparatorBody = (overrides?: {
    bToken?: string;
    tToken?: string;
    extraParams?: Array<{ key: string; value: string; enabled: boolean }>;
  }) => {
    const targetCustomizations: Record<string, any> = {};
    targetIds.forEach((tid) => {
      const baseTargetParams = (targetParamsMap[tid] || []).map((p) => ({
        key: p.key,
        value: p.value,
        enabled: p.enabled,
      }));
      const mergedParams = overrides?.extraParams
        ? [...baseTargetParams, ...overrides.extraParams]
        : baseTargetParams;

      targetCustomizations[tid] = {
        headers: (targetHeadersMap[tid] || []).map((h) => ({
          key: h.key,
          value: h.value,
          enabled: h.enabled,
        })),
        params: mergedParams,
      };
    });

    const baseParamsList = baselineParams.map((p) => ({
      key: p.key,
      value: p.value,
      enabled: p.enabled,
    }));

    return {
      workspaceId: activeWorkspaceId,
      baselineCollectionId: baselineId,
      targetCollectionIds: targetIds.filter((id) => !id.startsWith('temp-fixed-')),
      temporaryCollections:
        temporaryCollection && targetIds.includes(temporaryCollection.id)
          ? [temporaryCollection]
          : undefined,
      baselineEnvironmentId: baselineEnvId || undefined,
      targetEnvironmentId: targetEnvId || undefined,
      mode,
      ignoredFields: ignoredFields
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      compareHeaders,
      runLive,
      baselineToken:
        overrides?.bToken !== undefined ? overrides.bToken : baselineToken.trim(),
      targetToken:
        overrides?.tToken !== undefined ? overrides.tToken : targetToken.trim(),
      customHeaders,
      baselineCustomizations: {
        headers: baselineHeaders.map((h) => ({
          key: h.key,
          value: h.value,
          enabled: h.enabled,
        })),
        params: overrides?.extraParams
          ? [...baseParamsList, ...overrides.extraParams]
          : baseParamsList,
      },
      targetCustomizations,
      manualMappings,
      allowSelfSignedSsl: settings.allowSelfSignedSsl,
      timeoutMs: settings.defaultTimeoutMs,
    };
  };

  // Standard Single Parity Execution
  const handleRunComparison = async () => {
    if (!baselineId || targetIds.length === 0) {
      toast.warning('Select Collections', 'Choose a Baseline collection and at least 1 Target collection.');
      return;
    }

    setLoading(true);
    try {
      const payload = buildComparatorBody();
      // If only temporary collection is in targetIds, also pass originalCollectionId fallback if needed
      if (payload.targetCollectionIds.length === 0 && temporaryCollection) {
        payload.targetCollectionIds = [temporaryCollection.id];
      }
      const res = await fetch('/api/comparator', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Parity comparison failed');
      }
      setComparisonRun(data.comparisonRun);
      setExpandedDiffs({});
      toast.success(
        'Parity Audit Complete!',
        `${data.comparisonRun.summary?.totalMatched || 0}/${data.comparisonRun.summary?.totalEndpoints || 0} endpoints matched (${data.comparisonRun.summary?.matchRate || 0}%)`
      );
    } catch (err: any) {
      toast.error('Comparison Error', err.message);
    } finally {
      setLoading(false);
    }
  };

  // Multi-Case Matrix Execution
  const handleRunMultiCase = async () => {
    const activeCases = testCases.filter((tc) => tc.enabled);
    if (!baselineId || targetIds.length === 0) {
      toast.warning('Select Collections', 'Select both Baseline and Target collections first.');
      return;
    }
    if (activeCases.length === 0) {
      toast.warning('No Active Scenarios', 'Enable at least one scenario in the matrix.');
      return;
    }

    setIsMultiCaseRunning(true);
    setMultiCaseResults({});
    const collected: Record<string, any> = {};

    try {
      for (let i = 0; i < activeCases.length; i++) {
        const tc = activeCases[i];
        setMultiCaseProgress({ current: i + 1, total: activeCases.length, label: tc.name });
        const payload = buildComparatorBody({
          bToken: tc.baselineTokenOverride,
          tToken: tc.targetTokenOverride,
          extraParams: tc.paramOverrides,
        });
        const res = await fetch('/api/comparator', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.success && data.comparisonRun) {
          collected[tc.id] = data.comparisonRun;
          setMultiCaseResults({ ...collected });
        }
      }
      toast.success('Multi-Case Matrix Complete!', `Executed ${activeCases.length} parity scenarios.`);
    } catch (err: any) {
      toast.error('Multi-Case Error', err.message);
    } finally {
      setIsMultiCaseRunning(false);
    }
  };

  // Param Fixer & Auto-Sync Handlers
  const handleAnalyzeParamSync = async () => {
    const firstTargetId = targetIds.find((id) => !id.startsWith('temp-fixed-'));
    if (!baselineId || !firstTargetId) {
      toast.warning('Select Persisted Collections', 'Select Baseline and a persisted Target collection to analyze.');
      return;
    }
    setSyncAnalyzing(true);
    setShowParamFixerModal(true);
    try {
      const res = await fetch('/api/comparator/sync-params', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceCollectionId: baselineId,
          targetCollectionId: firstTargetId,
          action: 'preview',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync preview failed');
      setSyncPreviewData(data);
      setNewSyncedColName(`${data.targetCollectionName} (Synced Params)`);
    } catch (err: any) {
      toast.error('Param Sync Error', err.message);
    } finally {
      setSyncAnalyzing(false);
    }
  };

  const handleApplySyncAsNewCollection = async () => {
    const firstTargetId = targetIds.find((id) => !id.startsWith('temp-fixed-'));
    if (!baselineId || !firstTargetId) return;
    setSyncAnalyzing(true);
    try {
      const res = await fetch('/api/comparator/sync-params', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceCollectionId: baselineId,
          targetCollectionId: firstTargetId,
          action: 'create_collection',
          newCollectionName: newSyncedColName.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save synced collection');
      toast.success('Synced Collection Created!', `"${data.collection.name}" saved to PostgreSQL.`);
      setShowParamFixerModal(false);
      triggerCollectionsRefresh();
      setTargetIds([data.collection.id]);
    } catch (err: any) {
      toast.error('Save Synced Collection Failed', err.message);
    } finally {
      setSyncAnalyzing(false);
    }
  };

  // Convert ComparisonRun -> ReportData for HTML / Excel / PDF / CSV / JUnit exports
  const buildReportData = (): ReportData | null => {
    if (!comparisonRun) return null;
    const rawItems: any[] = Array.isArray(comparisonRun.diffs) ? comparisonRun.diffs : [];
    const summary = comparisonRun.summary || {};

    return {
      title: comparisonRun.name || 'API Parity Comparison Report',
      subtitle: `Mode: ${comparisonRun.mode} • ${summary.runLive ? 'Live HTTP Execution' : 'Static Definition Comparison'}`,
      type: 'COMPARISON',
      generatedAt: new Date(comparisonRun.createdAt || Date.now()).toLocaleString(),
      baselineName: summary.baselineName || 'Baseline Collection',
      targetName: summary.targetName || 'Target Collection',
      summary: {
        total: summary.totalEndpoints ?? rawItems.length,
        passedOrMatched: summary.totalMatched ?? 0,
        failedOrChanged: summary.totalDiffs ?? 0,
        rate: summary.matchRate ?? 0,
      },
      items: rawItems.map((item, idx) => ({
        index: idx + 1,
        name: item.name || item.endpoint || 'Endpoint',
        method: item.method || 'GET',
        url: item.url || item.baselineUrl || '',
        baselineUrl: item.baselineUrl || '',
        status: item.status === 'MATCHED' ? 'MATCHED' : 'CHANGED',
        verdict: item.verdict || item.status,
        verdictClass: item.verdictClass,
        findingAudit: item.findingAudit,
        baselineStatus: item.baselineStatusCode ?? item.baselineStatus ?? '-',
        newStatus: item.targetStatusCode ?? item.targetStatus ?? '-',
        responseTime: item.responseTime ?? 0,
        baselineResponseTime: item.baselineResponseTime ?? 0,
        targetCurl: item.targetCurl,
        baselineCurl: item.baselineCurl,
        baselineResponse: item.baselineResponse ?? item.baselineBody,
        targetResponse: item.targetResponse ?? item.targetBody,
        bodyDifferences: (item.diffs || []).map((d: any) => ({
          path: d.path,
          baseline: d.baselineValue,
          target: d.targetValue,
          type: d.type,
          severity: d.severity,
          message: d.message,
        })),
      })),
    };
  };

  const diffItems: any[] = useMemo(() => {
    const raw: any[] = Array.isArray(comparisonRun?.diffs) ? comparisonRun.diffs : [];
    return raw.filter((item) => {
      const v = (item.verdict || item.status || '').toUpperCase();
      if (filterVerdict === 'exact' && !v.includes('EXACT')) return false;
      if (filterVerdict === 'semantic' && !v.includes('SEMANTIC')) return false;
      if (filterVerdict === 'drift' && !v.includes('SCHEMA') && !v.includes('ERROR')) return false;
      if (
        filterVerdict === 'mismatch' &&
        !v.includes('MISMATCH') &&
        !v.includes('MISSING')
      ) {
        return false;
      }
      if (filterVerdict === 'added' && !v.includes('ADDED')) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          (item.name || '').toLowerCase().includes(q) ||
          (item.url || '').toLowerCase().includes(q) ||
          (item.baselineUrl || '').toLowerCase().includes(q) ||
          (item.method || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [comparisonRun, filterVerdict, searchQuery]);

  const baselineCollectionObj = allAvailableCollections.find((c) => c.id === baselineId);
  const firstTargetCollectionObj = allAvailableCollections.find((c) => c.id === targetIds[0]);

  // Multi-case aggregated endpoint rows
  const multiCaseMatrixRows = useMemo(() => {
    const activeCases = testCases.filter((tc) => tc.enabled && multiCaseResults[tc.id]);
    if (activeCases.length === 0) return [];
    const firstRunDiffs = multiCaseResults[activeCases[0].id]?.diffs || [];
    return firstRunDiffs.map((baseItem: any, idx: number) => {
      const perCase: Record<string, any> = {};
      activeCases.forEach((tc) => {
        const itemInCase =
          (multiCaseResults[tc.id]?.diffs || []).find(
            (d: any) =>
              (d.baselineRequestId && d.baselineRequestId === baseItem.baselineRequestId) ||
              d.name === baseItem.name
          ) || multiCaseResults[tc.id]?.diffs?.[idx];
        perCase[tc.id] = itemInCase;
      });
      return {
        name: baseItem.name || baseItem.endpoint,
        method: baseItem.method,
        perCase,
      };
    });
  }, [testCases, multiCaseResults]);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <GitCompare size={22} color="var(--accent)" /> API Parity Comparator &amp; Migration Audit Studio
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Compare Baseline vs Target collections (1-to-1 or 1-to-N), inspect side-by-side JSON diffs, edit &amp; save endpoint cURLs, and export Executive QA Reports
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => openImportModal(null)} className="btn btn-secondary">
            <Upload size={14} color="var(--info)" /> Import Collection
          </button>
          <button type="button" onClick={handleAnalyzeParamSync} className="btn btn-secondary">
            <Wand2 size={14} color="var(--warning)" /> Auto-Sync Missing Params
          </button>
          <button
            type="button"
            onClick={() => setShowMappingModal(true)}
            className="btn btn-secondary"
            title="Manually override Baseline -> Target endpoint pairing"
          >
            <Link2 size={14} color="var(--accent)" /> Endpoint Pairing ({Object.keys(manualMappings).length})
          </button>
        </div>
      </div>

      {/* Mode Switcher: Standard Single Run vs Multi-Case Scenario Matrix */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setExecutionMode('single')}
          className={executionMode === 'single' ? 'btn btn-primary' : 'btn btn-secondary'}
        >
          <GitCompare size={15} /> Standard Parity Audit (1-to-1 / 1-to-N)
        </button>
        <button
          type="button"
          onClick={() => setExecutionMode('multicase')}
          className={executionMode === 'multicase' ? 'btn btn-primary' : 'btn btn-secondary'}
        >
          <Layers size={15} /> Multi-Case Scenario Matrix (200 / 401 / 400 / Edge)
        </button>
      </div>

      {/* Configuration Card: Baseline vs Target Collections + Environments + Options */}
      <div className="glass-card space-y-5">
        <div className="grid-cols-2">
          {/* Baseline Side */}
          <div
            style={{
              padding: '14px',
              borderRadius: '10px',
              background: 'var(--bg-inset)',
              border: '1px solid rgba(56, 189, 248, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div className="flex items-center justify-between">
              <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--info)', textTransform: 'uppercase' }}>
                🏛️ Baseline Collection (Source of Truth)
              </span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {baselineCollectionObj?.requests?.length || 0} endpoints
              </span>
            </div>

            <select
              className="form-select"
              style={{ width: '100%' }}
              value={baselineId}
              onChange={(e) => setBaselineId(e.target.value)}
            >
              {allAvailableCollections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.requests?.length || 0} endpoints)
                </option>
              ))}
            </select>

            <div className="grid-cols-2">
              <div>
                <label style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                  <Globe size={11} style={{ display: 'inline', marginRight: 4 }} /> Baseline Environment
                </label>
                <select
                  className="form-select"
                  style={{ width: '100%', marginTop: '4px' }}
                  value={baselineEnvId}
                  onChange={(e) => setBaselineEnvId(e.target.value)}
                >
                  <option value="">No Environment</option>
                  {environments.map((env) => (
                    <option key={env.id} value={env.id}>
                      {env.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                  <Key size={11} style={{ display: 'inline', marginRight: 4 }} /> Baseline Token Override
                </label>
                <input
                  type="text"
                  className="form-input font-mono"
                  style={{ marginTop: '4px' }}
                  placeholder="Optional Bearer token..."
                  value={baselineToken}
                  onChange={(e) => setBaselineToken(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Target Side */}
          <div
            style={{
              padding: '14px',
              borderRadius: '10px',
              background: 'var(--bg-inset)',
              border: '1px solid rgba(52, 211, 153, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div className="flex items-center justify-between">
              <span style={{ fontSize: '11.5px', fontWeight: 800, color: 'var(--success)', textTransform: 'uppercase' }}>
                🚀 Target Collection(s) (New Gateway / v2)
              </span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {targetIds.length} selected
              </span>
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', maxHeight: '86px', overflowY: 'auto' }}>
              {allAvailableCollections.map((c) => {
                const selected = targetIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleTargetSelection(c.id)}
                    className={selected ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                    style={
                      selected
                        ? { background: '#059669', borderColor: 'var(--success)' }
                        : undefined
                    }
                  >
                    {selected && <Check size={12} />} {c.name} ({c.requests?.length || 0})
                  </button>
                );
              })}
            </div>

            <div className="grid-cols-2">
              <div>
                <label style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                  <Globe size={11} style={{ display: 'inline', marginRight: 4 }} /> Target Environment
                </label>
                <select
                  className="form-select"
                  style={{ width: '100%', marginTop: '4px' }}
                  value={targetEnvId}
                  onChange={(e) => setTargetEnvId(e.target.value)}
                >
                  <option value="">No Environment</option>
                  {environments.map((env) => (
                    <option key={env.id} value={env.id}>
                      {env.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 700 }}>
                  <Key size={11} style={{ display: 'inline', marginRight: 4 }} /> Target Token Override
                </label>
                <input
                  type="text"
                  className="form-input font-mono"
                  style={{ marginTop: '4px' }}
                  placeholder="Optional Bearer token..."
                  value={targetToken}
                  onChange={(e) => setTargetToken(e.target.value)}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Comparison Engine Controls Row */}
        <div className="stack-sm"
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 2fr auto',
            gap: '12px',
            alignItems: 'end',
          }}
        >
          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Diff Engine Mode
            </label>
            <select
              className="form-select"
              style={{ width: '100%', marginTop: '4px' }}
              value={mode}
              onChange={(e) => setMode(e.target.value as any)}
            >
              <option value="EXACT">EXACT — Keys, Types &amp; Values</option>
              <option value="STRUCTURAL">STRUCTURAL — JSON Keys &amp; Data Types Only</option>
              <option value="SCHEMA">SCHEMA — Contract Compatibility</option>
              <option value="FLEXIBLE">FLEXIBLE — Ignore Dynamic IDs &amp; Array Order</option>
            </select>
          </div>

          <div>
            <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Ignored Dynamic Fields (comma-separated, supports wildcards like *.updatedAt)
            </label>
            <input
              type="text"
              className="form-input font-mono"
              style={{ marginTop: '4px' }}
              value={ignoredFields}
              onChange={(e) => setIgnoredFields(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={runLive}
                onChange={(e) => setRunLive(e.target.checked)}
              />
              Live HTTP Execution
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={compareHeaders}
                onChange={(e) => setCompareHeaders(e.target.checked)}
              />
              Diff Headers
            </label>
            <button
              type="button"
              onClick={() => setShowCustomHeaders(!showCustomHeaders)}
              className="btn btn-secondary btn-sm"
            >
              Scoped Headers ({customHeaders.filter((h) => h.enabled && h.key).length})
            </button>
          </div>
        </div>

        {/* Optional Scoped Gateway Headers */}
        {showCustomHeaders && (
          <div
            style={{
              padding: '12px',
              borderRadius: '10px',
              background: 'var(--code-bg)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div className="flex items-center justify-between">
              <span style={{ fontSize: '12px', fontWeight: 700 }}>
                Scoped Gateway / Virtual Host Headers (applied to ALL, LOCAL, BASELINE, or TARGET)
              </span>
              <button
                type="button"
                onClick={() =>
                  setCustomHeaders([
                    ...customHeaders,
                    { key: '', value: '', description: '', scope: 'LOCAL', enabled: true },
                  ])
                }
                className="btn btn-secondary btn-sm"
              >
                <Plus size={12} /> Add Scoped Header
              </button>
            </div>
            {customHeaders.map((ch, idx) => (
              <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={ch.enabled}
                  onChange={(e) => {
                    const copy = [...customHeaders];
                    copy[idx].enabled = e.target.checked;
                    setCustomHeaders(copy);
                  }}
                />
                <select
                  className="form-select"
                  style={{ width: '130px' }}
                  value={ch.scope}
                  onChange={(e) => {
                    const copy = [...customHeaders];
                    copy[idx].scope = e.target.value as any;
                    setCustomHeaders(copy);
                  }}
                >
                  <option value="ALL">ALL</option>
                  <option value="LOCAL">LOCAL ONLY</option>
                  <option value="BASELINE">BASELINE</option>
                  <option value="TARGET">TARGET</option>
                </select>
                <input
                  className="form-input font-mono"
                  placeholder="Header key (e.g. Host, X-API-Key)"
                  value={ch.key}
                  onChange={(e) => {
                    const copy = [...customHeaders];
                    copy[idx].key = e.target.value;
                    setCustomHeaders(copy);
                  }}
                />
                <input
                  className="form-input font-mono"
                  placeholder="Header value or {{variable}}"
                  value={ch.value}
                  onChange={(e) => {
                    const copy = [...customHeaders];
                    copy[idx].value = e.target.value;
                    setCustomHeaders(copy);
                  }}
                />
                <button
                  type="button"
                  onClick={() => setCustomHeaders(customHeaders.filter((_, i) => i !== idx))}
                  className="btn btn-danger btn-sm"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Dual Collection Headers, Params & Editable Endpoint Studio */}
      {baselineId && targetIds.length > 0 && (
        <CollectionConfigStudio
          collections={allAvailableCollections}
          baselineId={baselineId}
          targetIds={targetIds}
          baselineHeaders={baselineHeaders}
          baselineParams={baselineParams}
          baselineModified={baselineModified}
          onUpdateBaselineHeader={(id, f, v) => {
            setBaselineHeaders((prev) => prev.map((h) => (h.id === id ? { ...h, [f]: v } : h)));
            setBaselineModified(true);
          }}
          onDeleteBaselineHeader={(id) => {
            setBaselineHeaders((prev) => prev.filter((h) => h.id !== id));
            setBaselineModified(true);
          }}
          onAddBaselineHeader={() => {
            setBaselineHeaders((prev) => [
              ...prev,
              { id: `bh_${Date.now()}`, key: '', value: '', enabled: true, count: 1, isCustom: true },
            ]);
            setBaselineModified(true);
          }}
          onUpdateBaselineParam={(id, f, v) => {
            setBaselineParams((prev) => prev.map((p) => (p.id === id ? { ...p, [f]: v } : p)));
            setBaselineModified(true);
          }}
          onDeleteBaselineParam={(id) => {
            setBaselineParams((prev) => prev.filter((p) => p.id !== id));
            setBaselineModified(true);
          }}
          onAddBaselineParam={() => {
            setBaselineParams((prev) => [
              ...prev,
              { id: `bp_${Date.now()}`, key: '', value: '', enabled: true, count: 1, isCustom: true },
            ]);
            setBaselineModified(true);
          }}
          onResetBaselineDefaults={() => {
            if (baselineCollectionObj) {
              setBaselineHeaders(extractHeadersFromCollection(baselineCollectionObj));
              setBaselineParams(extractParamsFromCollection(baselineCollectionObj));
              setBaselineModified(false);
            }
          }}
          targetHeadersMap={targetHeadersMap}
          targetParamsMap={targetParamsMap}
          targetModifiedMap={targetModifiedMap}
          onUpdateTargetHeader={(colId, id, f, v) => {
            setTargetHeadersMap((prev) => ({
              ...prev,
              [colId]: (prev[colId] || []).map((h) => (h.id === id ? { ...h, [f]: v } : h)),
            }));
            setTargetModifiedMap((prev) => ({ ...prev, [colId]: true }));
          }}
          onDeleteTargetHeader={(colId, id) => {
            setTargetHeadersMap((prev) => ({
              ...prev,
              [colId]: (prev[colId] || []).filter((h) => h.id !== id),
            }));
            setTargetModifiedMap((prev) => ({ ...prev, [colId]: true }));
          }}
          onAddTargetHeader={(colId) => {
            setTargetHeadersMap((prev) => ({
              ...prev,
              [colId]: [
                ...(prev[colId] || []),
                { id: `th_${Date.now()}`, key: '', value: '', enabled: true, count: 1, isCustom: true },
              ],
            }));
            setTargetModifiedMap((prev) => ({ ...prev, [colId]: true }));
          }}
          onUpdateTargetParam={(colId, id, f, v) => {
            setTargetParamsMap((prev) => ({
              ...prev,
              [colId]: (prev[colId] || []).map((p) => (p.id === id ? { ...p, [f]: v } : p)),
            }));
            setTargetModifiedMap((prev) => ({ ...prev, [colId]: true }));
          }}
          onDeleteTargetParam={(colId, id) => {
            setTargetParamsMap((prev) => ({
              ...prev,
              [colId]: (prev[colId] || []).filter((p) => p.id !== id),
            }));
            setTargetModifiedMap((prev) => ({ ...prev, [colId]: true }));
          }}
          onAddTargetParam={(colId) => {
            setTargetParamsMap((prev) => ({
              ...prev,
              [colId]: [
                ...(prev[colId] || []),
                { id: `tp_${Date.now()}`, key: '', value: '', enabled: true, count: 1, isCustom: true },
              ],
            }));
            setTargetModifiedMap((prev) => ({ ...prev, [colId]: true }));
          }}
          onResetTargetDefaults={(colId) => {
            const col = allAvailableCollections.find((c) => c.id === colId);
            if (col) {
              setTargetHeadersMap((prev) => ({ ...prev, [colId]: extractHeadersFromCollection(col) }));
              setTargetParamsMap((prev) => ({ ...prev, [colId]: extractParamsFromCollection(col) }));
              setTargetModifiedMap((prev) => ({ ...prev, [colId]: false }));
            }
          }}
          onEditEndpoint={handleOpenEndpointEditor}
        />
      )}

      {/* Primary Run Trigger */}
      {executionMode === 'single' ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={handleRunComparison}
            disabled={loading || !baselineId || targetIds.length === 0}
            className="btn btn-primary"
            style={{ padding: '12px 28px', fontSize: '14px', fontWeight: 800 }}
          >
            {loading ? <RefreshCw size={16} className="animate-spin" /> : <Play size={16} />}
            {loading ? 'Executing Parallel Parity Audit...' : 'Run Baseline vs Target Parity Audit'}
          </button>
        </div>
      ) : (
        <div className="glass-card space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>Multi-Case Parity Scenario Matrix</h3>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Verify that Baseline and Target behave identically across Happy Path, Unauthenticated, and Validation scenarios
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <button
                type="button"
                onClick={() =>
                  setTestCases((prev) => [
                    ...prev,
                    {
                      id: `custom_${Date.now()}`,
                      name: `Custom Case ${prev.length + 1}`,
                      badge: 'Custom',
                      description: 'Custom scenario override',
                      enabled: true,
                    },
                  ])
                }
                className="btn btn-secondary btn-sm"
              >
                <Plus size={13} /> Add Scenario
              </button>
              <button
                type="button"
                onClick={handleRunMultiCase}
                disabled={isMultiCaseRunning}
                className="btn btn-primary"
              >
                {isMultiCaseRunning ? <RefreshCw size={14} className="animate-spin" /> : <Play size={14} />}
                {isMultiCaseRunning
                  ? `Running (${multiCaseProgress.current}/${multiCaseProgress.total})...`
                  : 'Execute Multi-Case Matrix'}
              </button>
            </div>
          </div>

          <div className="grid-cols-2">
            {testCases.map((tc, idx) => (
              <div
                key={tc.id}
                style={{
                  padding: '12px',
                  borderRadius: '10px',
                  background: 'var(--code-bg)',
                  border: tc.enabled ? '1px solid var(--border-color)' : '1px solid var(--border-color)',
                  opacity: tc.enabled ? 1 : 0.6,
                }}
              >
                <div className="flex items-center justify-between">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '12.5px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={tc.enabled}
                      onChange={(e) => {
                        const copy = [...testCases];
                        copy[idx].enabled = e.target.checked;
                        setTestCases(copy);
                      }}
                    />
                    {tc.name}
                  </label>
                  <span className="badge badge-post" style={{ fontSize: '9.5px' }}>{tc.badge}</span>
                </div>
                <p style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>{tc.description}</p>
              </div>
            ))}
          </div>

          {/* Multi-Case Matrix Results Table */}
          {multiCaseMatrixRows.length > 0 && (
            <div className="table-wrapper" style={{ marginTop: '12px' }}>
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>Method</th>
                    <th>Endpoint</th>
                    {testCases
                      .filter((tc) => tc.enabled && multiCaseResults[tc.id])
                      .map((tc) => (
                        <th key={tc.id}>{tc.badge}</th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {multiCaseMatrixRows.map((row: any, rIdx: number) => (
                    <tr key={rIdx}>
                      <td>
                        <span className={`badge badge-${(row.method || 'GET').toLowerCase()}`}>
                          {row.method}
                        </span>
                      </td>
                      <td style={{ fontWeight: 700 }}>{row.name}</td>
                      {testCases
                        .filter((tc) => tc.enabled && multiCaseResults[tc.id])
                        .map((tc) => {
                          const cell = row.perCase[tc.id];
                          const v = cell?.verdict || cell?.status || '-';
                          const ok = v.includes('EXACT') || v.includes('SEMANTIC') || v.includes('ERROR PARITY');
                          return (
                            <td key={tc.id}>
                              <span className={`badge ${ok ? 'badge-passed' : 'badge-failed'}`}>
                                {v} ({cell?.baselineStatusCode ?? '-'}→{cell?.targetStatusCode ?? '-'})
                              </span>
                            </td>
                          );
                        })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Standard Comparison Results & Executive Export Hub */}
      {comparisonRun && executionMode === 'single' && (
        <div className="glass-card space-y-5">
          {/* Summary + Export Buttons */}
          <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h2 style={{ fontSize: '17px', fontWeight: 800 }}>{comparisonRun.name}</h2>
              <div style={{ display: 'flex', gap: '12px', fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px', flexWrap: 'wrap' }}>
                <span>
                  Total: <strong style={{ color: 'var(--text-secondary)' }}>{comparisonRun.summary?.totalEndpoints || 0}</strong>
                </span>
                <span>
                  Matched: <strong style={{ color: 'var(--success)' }}>{comparisonRun.summary?.totalMatched || 0}</strong>
                </span>
                <span>
                  Divergences: <strong style={{ color: 'var(--danger)' }}>{comparisonRun.summary?.totalDiffs || 0}</strong>
                </span>
                <span>
                  Compatibility Rate: <strong style={{ color: 'var(--info)' }}>{comparisonRun.summary?.matchRate || 0}%</strong>
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) openInteractiveParityReport(rpt, settings.maskSecretsInReports);
                }}
                className="btn btn-primary btn-sm"
              >
                <ExternalLink size={13} /> Open Interactive HTML Report
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) exportAsExcelXLSX(`parity_audit_${Date.now()}`, rpt, settings.maskSecretsInReports);
                }}
                className="btn btn-secondary btn-sm"
              >
                <FileSpreadsheet size={13} color="var(--success)" /> Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) exportAsPDF(`parity_audit_${Date.now()}`, rpt, settings.maskSecretsInReports);
                }}
                className="btn btn-secondary btn-sm"
              >
                <FileText size={13} color="var(--danger)" /> PDF (.pdf)
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) exportAsHTML(`parity_audit_${Date.now()}`, rpt, settings.maskSecretsInReports);
                }}
                className="btn btn-secondary btn-sm"
              >
                <FileCode size={13} color="var(--info)" /> .HTML
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) exportAsCSV(`parity_audit_${Date.now()}`, rpt);
                }}
                className="btn btn-secondary btn-sm"
              >
                .CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) exportAsJUnitXML(`parity_junit_${Date.now()}`, rpt.title, rpt.items);
                }}
                className="btn btn-secondary btn-sm"
              >
                JUnit .XML
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) exportAsJSON(`parity_audit_${Date.now()}`, rpt, settings.maskSecretsInReports);
                }}
                className="btn btn-secondary btn-sm"
              >
                <Download size={12} /> .JSON
              </button>
              <button
                type="button"
                onClick={() => {
                  const rpt = buildReportData();
                  if (rpt) openAndPrintParityReport(rpt, settings.maskSecretsInReports);
                }}
                className="btn btn-secondary btn-sm"
              >
                <Printer size={12} /> Print
              </button>
              {comparisonRun.id && (
                <Link
                  href={`/reports?runId=${comparisonRun.id}`}
                  className="btn btn-secondary btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  Reports Hub →
                </Link>
              )}
            </div>
          </div>

          {/* Search + Verdict Filter Tabs */}
          <div className="flex items-center justify-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: '240px' }}>
              <Search size={14} style={{ position: 'absolute', left: 12, top: 10, color: 'var(--text-dim)' }} />
              <input
                className="form-input"
                style={{ paddingLeft: '34px' }}
                placeholder="Filter compared endpoints by name, URL, or method..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {[
                { id: 'all', label: 'All' },
                { id: 'exact', label: 'Exact Match' },
                { id: 'semantic', label: 'Semantic Match' },
                { id: 'drift', label: 'Schema Drift / Error Parity' },
                { id: 'mismatch', label: 'Mismatch / Missing' },
                { id: 'added', label: 'Added in Target' },
              ].map((ft) => (
                <button
                  key={ft.id}
                  type="button"
                  onClick={() => setFilterVerdict(ft.id)}
                  className={filterVerdict === ft.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                >
                  {ft.label}
                </button>
              ))}
            </div>
          </div>

          {/* Endpoint Comparison Result Cards */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {diffItems.map((item: any, idx: number) => {
              const isOpen = !!expandedDiffs[idx];
              const verdict = (item.verdict || item.status || '').toUpperCase();
              const isGood = verdict.includes('EXACT') || verdict.includes('SEMANTIC');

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
                    onClick={() => setExpandedDiffs((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                    style={{
                      padding: '12px 16px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      <span className={`badge badge-${(item.method || 'GET').toLowerCase()}`}>
                        {item.method}
                      </span>
                      <span style={{ fontWeight: 700, fontSize: '13.5px' }}>
                        {item.name || item.endpoint}
                      </span>
                      <span style={{ fontSize: '11.5px', color: 'var(--text-dim)' }}>
                        HTTP {item.baselineStatusCode ?? '-'} → {item.targetStatusCode ?? '-'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                      {item.baselineRequestId && (
                        <button
                          type="button"
                          onClick={() => openEditorByRequestId(item.baselineRequestId)}
                          className="btn btn-secondary btn-sm"
                          title="Edit Baseline Endpoint cURL & Save to Collection"
                        >
                          <Terminal size={11} color="var(--info)" /> Edit Base cURL
                        </button>
                      )}
                      {item.targetRequestId && (
                        <button
                          type="button"
                          onClick={() => openEditorByRequestId(item.targetRequestId, targetIds[0])}
                          className="btn btn-secondary btn-sm"
                          title="Edit Target Endpoint cURL & Save to Collection"
                        >
                          <Terminal size={11} color="var(--success)" /> Edit Target cURL
                        </button>
                      )}
                      <span className={`badge ${isGood ? 'badge-passed' : 'badge-changed'}`}>
                        {verdict}
                      </span>
                    </div>
                  </div>

                  {isOpen && (
                    <div
                      style={{
                        padding: '14px 16px',
                        borderTop: '1px solid var(--border-color)',
                        background: 'var(--code-bg)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '14px',
                      }}
                    >
                      <div
                        style={{
                          padding: '8px 12px',
                          borderRadius: '6px',
                          background: 'rgba(56, 189, 248, 0.08)',
                          borderLeft: '3px solid var(--info)',
                          fontSize: '12px',
                          color: 'var(--info)',
                        }}
                      >
                        <strong>Audit Finding:</strong> {item.findingAudit}
                      </div>

                      {/* Side-by-Side cURLs with Copy & Edit */}
                      <div className="grid-cols-2">
                        <div style={{ background: 'var(--code-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px' }}>
                          <div className="flex items-center justify-between" style={{ marginBottom: '6px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--info)' }}>
                              🏛️ Baseline cURL (HTTP {item.baselineStatusCode ?? '-'} • {item.baselineResponseTime ?? 0}ms)
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(item.baselineCurl || '', `bc_${idx}`)}
                              className="btn btn-secondary btn-sm"
                            >
                              {copiedId === `bc_${idx}` ? <Check size={11} color="var(--success)" /> : <Copy size={11} />}
                              Copy
                            </button>
                          </div>
                          <pre className="font-mono" style={{ fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '130px', overflow: 'auto' }}>
                            {item.baselineCurl}
                          </pre>
                        </div>

                        <div style={{ background: 'var(--code-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px' }}>
                          <div className="flex items-center justify-between" style={{ marginBottom: '6px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--success)' }}>
                              🚀 Target cURL (HTTP {item.targetStatusCode ?? '-'} • {item.responseTime ?? 0}ms)
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(item.targetCurl || '', `tc_${idx}`)}
                              className="btn btn-secondary btn-sm"
                            >
                              {copiedId === `tc_${idx}` ? <Check size={11} color="var(--success)" /> : <Copy size={11} />}
                              Copy
                            </button>
                          </div>
                          <pre className="font-mono" style={{ fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '130px', overflow: 'auto' }}>
                            {item.targetCurl}
                          </pre>
                        </div>
                      </div>

                      {/* Side-by-Side Visual LCS JSON Diff Viewer */}
                      <JsonDiffViewer
                        baseline={item.baselineResponse ?? item.baselineBody}
                        target={item.targetResponse ?? item.targetBody}
                        baselineTitle={`Baseline Payload (HTTP ${item.baselineStatusCode ?? '-'})`}
                        targetTitle={`Target Payload (HTTP ${item.targetStatusCode ?? '-'})`}
                        maxHeight="360px"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Manual Endpoint Pairing Modal */}
      {showMappingModal && baselineCollectionObj && firstTargetCollectionObj && (
        <div className="modal-overlay">
          <div className="glass-panel" style={{ width: '100%', maxWidth: '760px', padding: '24px', maxHeight: '85vh', overflowY: 'auto' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '12px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 800 }}>
                Manual Endpoint Pairing Override ({baselineCollectionObj.name} → {firstTargetCollectionObj.name})
              </h2>
              <button onClick={() => setShowMappingModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '14px' }}>
              Leave on <strong>Auto-Match</strong> for intelligent 1-to-1 path/method pairing, or explicitly bind renamed routes (e.g., <code>/get-user</code> → <code>/v2/users/profile</code>).
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {(baselineCollectionObj.requests || []).map((bReq: any) => (
                <div
                  key={bReq.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: '10px',
                    alignItems: 'center',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    background: 'var(--code-bg)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ fontSize: '12px' }}>
                    <span className={`badge badge-${bReq.method.toLowerCase()}`} style={{ marginRight: 6 }}>
                      {bReq.method}
                    </span>
                    <strong>{bReq.name}</strong>
                  </div>
                  <select
                    className="form-select"
                    value={manualMappings[bReq.id] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setManualMappings((prev) => {
                        const copy = { ...prev };
                        if (!val) delete copy[bReq.id];
                        else copy[bReq.id] = val;
                        return copy;
                      });
                    }}
                  >
                    <option value="">✨ Auto-Match by Path / Method</option>
                    {(firstTargetCollectionObj.requests || []).map((tReq: any) => (
                      <option key={tReq.id} value={tReq.id}>
                        [{tReq.method}] {tReq.name} ({tReq.url})
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
              <button onClick={() => setShowMappingModal(false)} className="btn btn-primary">
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Param Fixer & Auto-Sync Modal */}
      {showParamFixerModal && (
        <div className="modal-overlay">
          <div className="glass-panel" style={{ width: '100%', maxWidth: '720px', padding: '24px', maxHeight: '86vh', overflowY: 'auto' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '12px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Wand2 size={18} color="var(--warning)" /> Parameter &amp; Header Auto-Sync Analyzer
              </h2>
              <button onClick={() => setShowParamFixerModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>

            {syncAnalyzing && !syncPreviewData ? (
              <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Analyzing Baseline vs Target query parameters and headers...
              </div>
            ) : syncPreviewData ? (
              <div className="space-y-4">
                <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                  Matched <strong>{syncPreviewData.totalMatchedEndpoints}</strong> of{' '}
                  <strong>{syncPreviewData.totalEndpoints}</strong> endpoints. Found{' '}
                  <strong style={{ color: 'var(--warning)' }}>{syncPreviewData.totalMissingParamsCount}</strong> missing query params and{' '}
                  <strong style={{ color: 'var(--info)' }}>{syncPreviewData.totalMissingHeadersCount}</strong> missing headers in Target.
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    className="form-input"
                    value={newSyncedColName}
                    onChange={(e) => setNewSyncedColName(e.target.value)}
                    placeholder="New Synced Collection Name..."
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (syncPreviewData.temporaryFixedCollection) {
                        setTemporaryCollection(syncPreviewData.temporaryFixedCollection);
                        setTargetIds([syncPreviewData.temporaryFixedCollection.id]);
                        setShowParamFixerModal(false);
                        toast.info('Temporary Collection Active', 'Ready for non-destructive comparison.');
                      }
                    }}
                    className="btn btn-secondary"
                  >
                    Use Temporary Copy
                  </button>
                  <button
                    type="button"
                    onClick={handleApplySyncAsNewCollection}
                    disabled={syncAnalyzing}
                    className="btn btn-primary"
                  >
                    Save as New DB Collection
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Editable Endpoint cURL & Request Studio Modal */}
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

