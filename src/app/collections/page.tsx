'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  FolderTree,
  Plus,
  Upload,
  Download,
  Trash2,
  Play,
  Folder,
  FolderPlus,
  Send,
  Search,
  X,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Globe,
  Key,
  Copy,
  Check,
  Terminal,
  Edit3,
  Save,
  CopyPlus,
  RotateCcw,
  Sliders,
  ArrowDown,
  ArrowUp,
  GripVertical,
  KeyRound,
} from 'lucide-react';
import { downloadFile } from '@/lib/report-downloader';
import {
  exportToPostmanV21,
  exportToOpenApi30,
  exportToCurlScript,
  exportToApiForgeJson,
} from '@/lib/collection-exporter';
import { authAfterCurlEdit, buildCurlFromRequest, parseCurlCommand } from '@/lib/curl-parser';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import { api, withConfirmation } from '@/lib/client-api';
import CodeEditor from '@/components/CodeEditor';
import SharedSettingsDialog, { type SharedSettingsTarget } from '@/components/SharedSettingsDialog';
import CurlRequestEditorModal, { EditableEndpointModel } from '@/components/CurlRequestEditorModal';

function CollectionsStudioInner() {
  const searchParams = useSearchParams();
  const { toast, confirm } = useToast();

  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const environments = useAppStore((s) => s.environments);
  const setActiveEnvironmentId = useAppStore((s) => s.setActiveEnvironmentId);
  const getActiveVariablesMap = useAppStore((s) => s.getActiveVariablesMap);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const collectionsRefreshTick = useAppStore((s) => s.collectionsRefreshTick);
  const triggerCollectionsRefresh = useAppStore((s) => s.triggerCollectionsRefresh);
  const settings = useAppStore((s) => s.settings);

  const [collections, setCollections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);

  // Collection Create / Rename Modal
  const [showColModal, setShowColModal] = useState(false);
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [colName, setColName] = useState('');
  const [colDesc, setColDesc] = useState('');
  const [colTags, setColTags] = useState('REST, v1');

  // New Folder Modal
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Export Dropdown
  const [exportDropdownColId, setExportDropdownColId] = useState<string | null>(null);

  const [sharedTarget, setSharedTarget] = useState<SharedSettingsTarget | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  // Filters inside Selected Collection
  const [selectedFolderFilter, setSelectedFolderFilter] = useState<string>('ALL');
  const [endpointSearchQuery, setEndpointSearchQuery] = useState('');
  const [endpointMethodFilter, setEndpointMethodFilter] = useState('ALL');

  // Inline Editable cURL Panels (map of req.id -> current curl text)
  const [expandedCurlIds, setExpandedCurlIds] = useState<Record<string, boolean>>({});
  const [inlineCurlDrafts, setInlineCurlDrafts] = useState<Record<string, string>>({});
  const [savingInlineCurlId, setSavingInlineCurlId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Full Endpoint & cURL Editor Modal
  const [editorEndpoint, setEditorEndpoint] = useState<EditableEndpointModel | null>(null);
  const [editorMode, setEditorMode] = useState<'curl' | 'builder'>('curl');

  // In-Page Runner & Live Execution Results
  const [forceToken, setForceToken] = useState<string>('');
  const [isRunningAll, setIsRunningAll] = useState(false);
  const [runningEndpointId, setRunningEndpointId] = useState<string | null>(null);
  const [runResults, setRunResults] = useState<Record<string, any>>({});
  const [expandedResults, setExpandedResults] = useState<Record<string, boolean>>({});
  const [runSummary, setRunSummary] = useState<{
    runId?: string;
    total: number;
    passed: number;
    failed: number;
    rate: number;
    durationMs: number;
  } | null>(null);

  const fetchCollections = useCallback(async () => {
    setLoading(true);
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
          return data[0]?.id || null;
        });
      }
    } catch (err) {
      console.error('Failed to load collections:', err);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, searchParams]);

  useEffect(() => {
    fetchCollections();
  }, [fetchCollections, collectionsRefreshTick]);

  const selectedCollection = collections.find((c) => c.id === selectedCollectionId) || null;
  const activeVariables = getActiveVariablesMap();

  // Open Create or Edit Collection Modal
  const openCreateCollectionModal = () => {
    setEditingColId(null);
    setColName('');
    setColDesc('');
    setColTags('REST, v1');
    setShowColModal(true);
  };

  const openEditCollectionModal = (col: any, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingColId(col.id);
    setColName(col.name || '');
    setColDesc(col.description || '');
    setColTags(Array.isArray(col.tags) ? col.tags.join(', ') : '');
    setShowColModal(true);
  };

  const handleSaveCollection = async () => {
    if (!colName.trim()) {
      toast.warning('Name Required', 'Please provide a collection name.');
      return;
    }
    try {
      const tagsArray = colTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      if (editingColId) {
        const res = await fetch(`/api/collections/${editingColId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: colName.trim(), description: colDesc, tags: tagsArray }),
        });
        if (!res.ok) throw new Error('Failed to update collection');
        toast.success('Collection Updated', `"${colName.trim()}" saved.`);
      } else {
        const res = await fetch('/api/collections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspaceId: activeWorkspaceId,
            name: colName.trim(),
            description: colDesc,
            tags: tagsArray,
          }),
        });
        const created = await res.json();
        if (!res.ok) throw new Error(created.error || 'Failed to create collection');
        setSelectedCollectionId(created.id);
        toast.success('Collection Created', `"${created.name}" is ready.`);
      }
      setShowColModal(false);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Collection Save Failed', err.message);
    }
  };

  const handleDeleteCollection = async (col: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await confirm({
      title: 'Delete Collection?',
      message: `Are you sure you want to permanently delete "${col.name}" and all ${col.requests?.length || 0} endpoints inside it?`,
      confirmLabel: 'Delete Collection',
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/collections/${col.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      toast.success('Collection Deleted', `"${col.name}" was removed.`);
      if (selectedCollectionId === col.id) setSelectedCollectionId(null);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Delete Error', err.message);
    }
  };

  const handleExportCollection = (col: any, format: 'postman' | 'openapi-yaml' | 'openapi-json' | 'curl' | 'apiforge') => {
    const slug = (col.name || 'collection').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    setExportDropdownColId(null);
    if (format === 'postman') {
      downloadFile(`${slug}.postman_collection.json`, exportToPostmanV21(col), 'application/json');
      toast.success('Exported Postman v2.1', `${slug}.postman_collection.json downloaded.`);
    } else if (format === 'openapi-yaml') {
      downloadFile(`${slug}.openapi.yaml`, exportToOpenApi30(col, 'yaml'), 'text/yaml');
      toast.success('Exported OpenAPI 3.0 YAML', `${slug}.openapi.yaml downloaded.`);
    } else if (format === 'openapi-json') {
      downloadFile(`${slug}.openapi.json`, exportToOpenApi30(col, 'json'), 'application/json');
      toast.success('Exported OpenAPI 3.0 JSON', `${slug}.openapi.json downloaded.`);
    } else if (format === 'curl') {
      downloadFile(`${slug}_curls.sh`, exportToCurlScript(col), 'text/x-shellscript');
      toast.success('Exported Multi-cURL Script', `${slug}_curls.sh downloaded.`);
    } else {
      downloadFile(`${slug}.apiforge.json`, exportToApiForgeJson(col), 'application/json');
      toast.success('Exported APIForge Backup', `${slug}.apiforge.json downloaded.`);
    }
  };

  // Folder CRUD
  const handleCreateFolder = async () => {
    if (!selectedCollection || !newFolderName.trim()) return;
    try {
      const res = await fetch('/api/collections/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collectionId: selectedCollection.id,
          name: newFolderName.trim(),
        }),
      });
      if (!res.ok) throw new Error('Failed to create folder');
      toast.success('Folder Created', `Folder "${newFolderName.trim()}" added.`);
      setNewFolderName('');
      setShowFolderModal(false);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Folder Error', err.message);
    }
  };

  const handleDeleteFolder = async (folder: any) => {
    const ok = await confirm({
      title: 'Delete Folder?',
      message: `Delete folder "${folder.name}"? Endpoints inside will become ungrouped or removed.`,
      confirmLabel: 'Delete Folder',
      danger: true,
    });
    if (!ok) return;
    try {
      await fetch(`/api/collections/folders?id=${encodeURIComponent(folder.id)}`, { method: 'DELETE' });
      if (selectedFolderFilter === folder.id) setSelectedFolderFilter('ALL');
      toast.success('Folder Removed', `"${folder.name}" deleted.`);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Folder Delete Failed', err.message);
    }
  };

  /** Moves an endpoint to the place of another one that is currently shown. The rest keeps its order. */
  const moveRequest = async (id: string, beforeOrAfter: string | undefined) => {
    if (!selectedCollection || !beforeOrAfter || id === beforeOrAfter) return;
    const ids: string[] = selectedCollection.requests.map((r: any) => r.id);
    const [from, to] = [ids.indexOf(id), ids.indexOf(beforeOrAfter)];
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    const byId = new Map(selectedCollection.requests.map((r: any) => [r.id, r]));
    setCollections((prev) => prev.map((c) => (c.id === selectedCollection.id ? { ...c, requests: ids.map((x) => byId.get(x)) } : c)));
    try {
      await api(`/api/collections/${selectedCollection.id}/order`, { requestIds: ids }, 'PUT');
    } catch (err: any) {
      toast.error('Could not save the order', err.message);
      triggerCollectionsRefresh();
    }
  };

  // Inline Editable cURL Helpers
  const getGeneratedCurlForReq = (req: any) =>
    buildCurlFromRequest({
      method: req.method || 'GET',
      url: req.url || '',
      headers: Array.isArray(req.headers) ? req.headers : [],
      queryParams: Array.isArray(req.queryParams) ? req.queryParams : [],
      bodyType: req.bodyType || 'none',
      body: req.body || '',
      auth: req.auth || { type: 'none' },
    });

  const toggleInlineCurl = (req: any) => {
    const isOpening = !expandedCurlIds[req.id];
    setExpandedCurlIds((prev) => ({ ...prev, [req.id]: isOpening }));
    if (isOpening && inlineCurlDrafts[req.id] === undefined) {
      setInlineCurlDrafts((prev) => ({ ...prev, [req.id]: getGeneratedCurlForReq(req) }));
    }
  };

  const handleSaveInlineCurl = async (req: any) => {
    const draft = inlineCurlDrafts[req.id];
    if (!draft || !draft.trim()) {
      toast.warning('Empty cURL', 'Please enter a valid cURL command before saving.');
      return;
    }
    const parsedCheck = parseCurlCommand(draft);
    if (!parsedCheck.url) {
      toast.warning('Invalid cURL URL', 'Could not detect a valid URL inside the edited cURL command.');
      return;
    }

    setSavingInlineCurlId(req.id);
    try {
      const res = await fetch('/api/requests', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: req.id,
          name: req.name,
          folderId: req.folderId || null,
          curl: draft,
          preScript: req.preScript,
          postScript: req.postScript,
          assertions: req.assertions,
        }),
      });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || 'Failed to save cURL');

      // Refresh local inline draft to clean canonical cURL
      setInlineCurlDrafts((prev) => ({
        ...prev,
        [req.id]: getGeneratedCurlForReq(updated),
      }));
      toast.success(
        'cURL Saved to Collection!',
        `"${updated.name}" (${updated.method} ${updated.url}) updated in PostgreSQL.`
      );
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Save Failed', err.message);
    } finally {
      setSavingInlineCurlId(null);
    }
  };

  const handleTestInlineCurl = async (req: any) => {
    const draft = inlineCurlDrafts[req.id] ?? getGeneratedCurlForReq(req);
    const parsed = parseCurlCommand(draft);
    if (!parsed.url) {
      toast.warning('Missing URL', 'Cannot execute cURL without a valid target URL.');
      return;
    }

    setRunningEndpointId(req.id);
    try {
      const data = await withConfirmation(confirm, (flags) =>
        api('/api/execute', {
          ...flags,
          workspaceId: activeWorkspaceId,
          method: parsed.method,
          url: parsed.url,
          headers: parsed.headers,
          queryParams: parsed.queryParams,
          bodyType: parsed.bodyType,
          body: parsed.body,
          auth: authAfterCurlEdit(parsed, req.auth),
          collectionId: req.collectionId,
          folderId: req.folderId,
          settings: req.settings,
          preScript: req.preScript || '',
          postScript: req.postScript || '',
          assertions: req.assertions || [],
          environmentId: activeEnvironmentId || undefined,
          allowSelfSignedSsl: settings.allowSelfSignedSsl,
          timeoutMs: settings.defaultTimeoutMs,
        })
      );
      if (!data) return;
      setRunResults((prev) => ({
        ...prev,
        [req.id]: {
          url: data.finalUrl || parsed.url,
          statusCode: data.statusCode,
          responseTime: data.responseTime,
          responseSize: data.responseSize,
          status: data.status,
          assertions: data.assertions || [],
          requestData: { headers: parsed.headers, body: parsed.body },
          responseData: { body: data.body, headers: data.headers },
          error: data.error,
        },
      }));
      setExpandedResults((prev) => ({ ...prev, [req.id]: true }));
      toast.info(`Executed ${parsed.method}`, `HTTP ${data.statusCode} in ${data.responseTime}ms`);
    } catch (err: any) {
      toast.error('Execution Error', err.message);
    } finally {
      setRunningEndpointId(null);
    }
  };

  // Full Modal Editor Openers
  const openFullEndpointEditor = (req: any, mode: 'curl' | 'builder' = 'curl') => {
    setEditorMode(mode);
    setEditorEndpoint({
      id: req.id,
      collectionId: req.collectionId || selectedCollection?.id || '',
      folderId: req.folderId || null,
      name: req.name || '',
      method: req.method || 'GET',
      url: req.url || '',
      headers: Array.isArray(req.headers) ? req.headers : [],
      queryParams: Array.isArray(req.queryParams) ? req.queryParams : [],
      bodyType: req.bodyType || 'none',
      body: typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? '', null, 2),
      auth: req.auth || { type: 'none' },
      preScript: req.preScript || '',
      postScript: req.postScript || '',
      assertions: Array.isArray(req.assertions) ? req.assertions : [],
      settings: req.settings || {},
    });
  };

  const openAddEndpointModal = (mode: 'curl' | 'builder' = 'curl') => {
    if (!selectedCollection) return;
    setEditorMode(mode);
    setEditorEndpoint({
      id: undefined,
      collectionId: selectedCollection.id,
      folderId:
        selectedFolderFilter !== 'ALL' && selectedFolderFilter !== 'UNGROUPED'
          ? selectedFolderFilter
          : null,
      name: 'New API Endpoint',
      method: 'GET',
      url: 'https://jsonplaceholder.typicode.com/users/1',
      headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
      queryParams: [],
      bodyType: 'none',
      body: '',
      auth: { type: 'none' },
      preScript: '',
      postScript: '',
      assertions: [{ type: 'status', operator: 'equals', expected: '200' }],
    });
  };

  const handleCloneEndpoint = async (req: any) => {
    try {
      const res = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          collectionId: req.collectionId || selectedCollection?.id,
          folderId: req.folderId || null,
          name: `${req.name} (Copy)`,
          method: req.method,
          url: req.url,
          headers: req.headers || [],
          queryParams: req.queryParams || [],
          bodyType: req.bodyType || 'none',
          body: req.body || '',
          auth: req.auth || { type: 'none' },
          preScript: req.preScript || '',
          postScript: req.postScript || '',
          assertions: req.assertions || [],
          settings: req.settings || {},
        }),
      });
      if (!res.ok) throw new Error('Clone failed');
      toast.success('Endpoint Cloned', `Created "${req.name} (Copy)".`);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Clone Failed', err.message);
    }
  };

  const handleDeleteEndpoint = async (req: any) => {
    const ok = await confirm({
      title: 'Delete Endpoint?',
      message: `Delete "${req.name}" (${req.method} ${req.url}) from "${selectedCollection?.name}"?`,
      confirmLabel: 'Delete Endpoint',
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/requests?id=${encodeURIComponent(req.id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete endpoint');
      toast.success('Endpoint Deleted', `"${req.name}" removed from collection.`);
      triggerCollectionsRefresh();
    } catch (err: any) {
      toast.error('Delete Failed', err.message);
    }
  };

  // In-Page Runner Handlers
  const runRequests = (requestIds: string[]) =>
    withConfirmation(confirm, (flags) =>
      api('/api/runner', {
        ...flags,
        workspaceId: activeWorkspaceId,
        collectionId: selectedCollection?.id,
        requestIds,
        environmentId: activeEnvironmentId || undefined,
        forceToken: forceToken.trim() || undefined,
        allowSelfSignedSsl: settings.allowSelfSignedSsl,
        timeoutMs: settings.defaultTimeoutMs,
        blockDestructive: settings.prodProtection && settings.blockDestructive,
      })
    );
  const handleRunAll = async (targetRequests: any[]) => {
    if (!selectedCollection || targetRequests.length === 0) return;
    setIsRunningAll(true);
    try {
      const data = await runRequests(targetRequests.map((r) => r.id));
      if (!data) return;
      if (data.success && data.testRun) {
        const resultsMap: Record<string, any> = {};
        (data.testRun.results || []).forEach((r: any) => {
          if (r.apiRequestId) resultsMap[r.apiRequestId] = r;
        });
        setRunResults((prev) => ({ ...prev, ...resultsMap }));
        setRunSummary({
          runId: data.testRun.id,
          total: data.testRun.totalTests,
          passed: data.testRun.passedTests,
          failed: data.testRun.failedTests,
          rate: data.testRun.passRate,
          durationMs: data.testRun.durationMs,
        });
        toast.success(
          'Collection Run Complete',
          `${data.testRun.passedTests}/${data.testRun.totalTests} passed (${data.testRun.passRate}%)`
        );
      } else {
        toast.error('Runner Failed', data.error || 'Execution failed');
      }
    } catch (err: any) {
      toast.error('Runner Error', err.message);
    } finally {
      setIsRunningAll(false);
    }
  };

  const handleRunSingle = async (req: any) => {
    if (!selectedCollection || !req.id) return;
    setRunningEndpointId(req.id);
    try {
      const data = await runRequests([req.id]);
      if (!data) return;
      if (data.success && data.testRun && data.testRun.results?.[0]) {
        const r = data.testRun.results[0];
        setRunResults((prev) => ({ ...prev, [req.id]: r }));
        setExpandedResults((prev) => ({ ...prev, [req.id]: true }));
      } else {
        toast.error('Execution Failed', data.error || 'Endpoint execution failed');
      }
    } catch (err: any) {
      toast.error('Execution Error', err.message);
    } finally {
      setRunningEndpointId(null);
    }
  };

  const handleCopyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  // Filtered Endpoints for Selected Collection
  const allRequests: any[] = selectedCollection?.requests || [];
  const folders: any[] = selectedCollection?.folders || [];
  const folderNameMap = new Map<string, string>(folders.map((f) => [f.id, f.name]));

  const filteredRequests = allRequests.filter((req) => {
    if (selectedFolderFilter === 'UNGROUPED' && req.folderId) return false;
    if (
      selectedFolderFilter !== 'ALL' &&
      selectedFolderFilter !== 'UNGROUPED' &&
      req.folderId !== selectedFolderFilter
    ) {
      return false;
    }
    if (endpointMethodFilter !== 'ALL' && (req.method || '').toUpperCase() !== endpointMethodFilter) {
      return false;
    }
    if (endpointSearchQuery.trim()) {
      const q = endpointSearchQuery.toLowerCase();
      return (
        (req.name || '').toLowerCase().includes(q) ||
        (req.url || '').toLowerCase().includes(q) ||
        (req.method || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header Action Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl md:text-2xl font-extrabold flex items-center gap-2.5">
            <FolderTree size={22} color="var(--accent)" className="shrink-0" />
            <span>API Collections &amp; Editable cURL Studio</span>
          </h1>
          <p className="text-xs sm:text-sm text-[color:var(--text-muted)] mt-1 max-w-3xl">
            Import Postman, OpenAPI/Swagger, or Multi-cURL collections — inspect, edit, test, and save endpoint cURLs directly to PostgreSQL
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openImportModal(null)}
            className="btn btn-primary text-xs sm:text-sm"
          >
            <Upload size={14} /> Import Collection
          </button>
          {selectedCollection && (
            <button
              type="button"
              onClick={() => openImportModal(selectedCollection.id)}
              className="btn btn-secondary text-xs sm:text-sm max-w-full"
              title="Append Postman, OpenAPI, or cURL endpoints into the currently selected collection"
            >
              <CopyPlus size={14} color="var(--info)" className="shrink-0" />
              <span className="truncate">
                Import into &ldquo;<span className="inline-block max-w-[120px] sm:max-w-[180px] truncate align-bottom">{selectedCollection.name}</span>&rdquo;
              </span>
            </button>
          )}
          <button type="button" onClick={openCreateCollectionModal} className="btn btn-secondary text-xs sm:text-sm">
            <Plus size={14} color="var(--success)" /> New Collection
          </button>
        </div>
      </div>

      {/* Create / Edit Collection Modal */}
      {showColModal && (
        <div className="modal-overlay p-4">
          <div className="glass-panel w-full max-w-lg p-5 sm:p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base sm:text-lg font-extrabold">
                {editingColId ? 'Edit Collection' : 'Create New Collection'}
              </h2>
              <button onClick={() => setShowColModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>
            <div className="flex flex-col gap-3">
              <div>
                <label className="text-[11px] font-bold text-[color:var(--text-muted)] uppercase">
                  Collection Name
                </label>
                <input
                  className="form-input mt-1"
                  placeholder="e.g., Payment Gateway Service v2"
                  value={colName}
                  onChange={(e) => setColName(e.target.value)}
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[color:var(--text-muted)] uppercase">
                  Description
                </label>
                <textarea
                  className="form-input mt-1"
                  rows={2}
                  placeholder="Optional overview of endpoints and services..."
                  value={colDesc}
                  onChange={(e) => setColDesc(e.target.value)}
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[color:var(--text-muted)] uppercase">
                  Tags (comma-separated)
                </label>
                <input
                  className="form-input mt-1"
                  placeholder="Orders, v2, Microservice"
                  value={colTags}
                  onChange={(e) => setColTags(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 mt-2">
                <button onClick={() => setShowColModal(false)} className="btn btn-secondary">
                  Cancel
                </button>
                <button onClick={handleSaveCollection} className="btn btn-primary">
                  <Save size={14} /> {editingColId ? 'Save Changes' : 'Create Collection'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {sharedTarget && <SharedSettingsDialog target={sharedTarget} onClose={() => setSharedTarget(null)} onSaved={() => { setSharedTarget(null); triggerCollectionsRefresh(); }} />}

      {/* Create Folder Modal */}
      {showFolderModal && selectedCollection && (
        <div className="modal-overlay p-4">
          <div className="glass-panel w-full max-w-md p-5 sm:p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3.5">
              <h3 className="text-sm sm:text-base font-extrabold truncate pr-2">
                New Folder in &ldquo;{selectedCollection.name}&rdquo;
              </h3>
              <button onClick={() => setShowFolderModal(false)} className="btn btn-secondary btn-sm shrink-0">
                <X size={14} />
              </button>
            </div>
            <input
              className="form-input"
              placeholder="e.g., Authentication, Checkout, Admin"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
            />
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setShowFolderModal(false)} className="btn btn-secondary">
                Cancel
              </button>
              <button onClick={handleCreateFolder} className="btn btn-primary">
                <FolderPlus size={14} /> Create Folder
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collection Cards Grid */}
      {collections.length === 0 && !loading ? (
        <div
          className="glass-card p-8 sm:p-12 text-center flex flex-col items-center gap-3"
        >
          <FolderTree size={40} color="var(--primary)" />
          <h2 className="text-base sm:text-lg font-extrabold">No API Collections in This Workspace Yet</h2>
          <p className="text-xs sm:text-sm text-[color:var(--text-muted)] max-w-lg">
            Import an existing Postman v2.1 JSON, OpenAPI 3.0 YAML/JSON spec, or paste raw cURL commands — or create a fresh collection from scratch.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5 mt-2">
            <button onClick={() => openImportModal(null)} className="btn btn-primary">
              <Upload size={15} /> Import Collection Now
            </button>
            <button onClick={openCreateCollectionModal} className="btn btn-secondary">
              <Plus size={15} /> Create Empty Collection
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {collections.map((col) => {
            const isSelected = selectedCollection?.id === col.id;
            const showExport = exportDropdownColId === col.id;
            return (
              <div
                key={col.id}
                onClick={() => {
                  setSelectedCollectionId(col.id);
                  setSelectedFolderFilter('ALL');
                  setRunSummary(null);
                }}
                className={`glass-card p-4 sm:p-5 transition-all ${
                  isSelected ? 'border-brand-500 ring-1 ring-brand-500/30' : ''
                }`}
                style={{
                  cursor: 'pointer',
                  position: 'relative',
                  border: isSelected ? '1px solid var(--primary)' : undefined,
                  boxShadow: isSelected ? '0 0 0 1px rgba(99, 102, 241, 0.35)' : undefined,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Folder size={18} color={isSelected ? 'var(--accent)' : 'var(--text-dim)'} className="shrink-0" />
                    <span
                      className="text-sm sm:text-[14.5px] font-extrabold truncate"
                      title={col.name}
                    >
                      {col.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={(e) => openEditCollectionModal(col, e)}
                      className="btn btn-secondary btn-sm p-1.5"
                      title="Rename / Edit Collection"
                    >
                      <Edit3 size={12} />
                    </button>
                    <div style={{ position: 'relative' }}>
                      <button
                        type="button"
                        onClick={() => setExportDropdownColId(showExport ? null : col.id)}
                        className="btn btn-secondary btn-sm p-1.5"
                        title="Export Collection (Postman, OpenAPI, cURL, APIForge)"
                      >
                        <Download size={12} />
                      </button>
                      {showExport && (
                        <div
                          className="glass-panel"
                          style={{
                            position: 'absolute',
                            right: 0,
                            top: '30px',
                            width: '215px',
                            padding: '6px',
                            zIndex: 50,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px',
                          }}
                        >
                          {[
                            { id: 'postman', label: 'Postman Collection v2.1 (.json)' },
                            { id: 'openapi-yaml', label: 'OpenAPI 3.0 Spec (.yaml)' },
                            { id: 'openapi-json', label: 'OpenAPI 3.0 Spec (.json)' },
                            { id: 'curl', label: 'Executable cURL Script (.sh)' },
                            { id: 'apiforge', label: 'APIForge Native Backup (.json)' },
                          ].map((fmt) => (
                            <button
                              key={fmt.id}
                              type="button"
                              onClick={() => handleExportCollection(col, fmt.id as any)}
                              style={{
                                textAlign: 'left',
                                background: 'transparent',
                                border: 'none',
                                color: 'var(--text-secondary)',
                                padding: '7px 10px',
                                borderRadius: '6px',
                                fontSize: '11.5px',
                                cursor: 'pointer',
                              }}
                              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(99, 102, 241, 0.2)')}
                              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                            >
                              {fmt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteCollection(col, e)}
                      className="btn btn-danger btn-sm p-1.5"
                      title="Delete Collection"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {col.description && (
                  <p
                    className="text-xs text-[color:var(--text-muted)] mt-2 truncate"
                    title={col.description}
                  >
                    {col.description}
                  </p>
                )}

                <div className="flex items-center justify-between flex-wrap gap-2 mt-3 pt-2.5 border-t border-[color:var(--border-color)] text-xs text-[color:var(--text-muted)]">
                  <span>
                    <strong className="text-[color:var(--text-main)]">{col.requests?.length || 0}</strong> Endpoints &bull;{' '}
                    <strong className="text-[color:var(--text-main)]">{col.folders?.length || 0}</strong> Folders
                  </span>
                  <span className={`font-bold shrink-0 ${isSelected ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-dim)]'}`}>
                    {isSelected ? 'Viewing Studio ●' : 'Open →'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Collection Expanded Studio */}
      {selectedCollection && (
        <div className="glass-card space-y-4 p-4 sm:p-6" style={{ border: '1px solid var(--border-color)' }}>
          {/* Studio Top Control Bar */}
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5 pb-3.5 border-b border-[color:var(--border-color)]">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-extrabold">{selectedCollection.name}</h2>
                <span className="badge badge-get">{allRequests.length} Endpoints</span>
                {folders.length > 0 && <span className="badge badge-post">{folders.length} Folders</span>}
              </div>
              <p className="text-xs text-[color:var(--text-muted)] mt-1">
                Click <strong>Edit cURL</strong> on any endpoint below to modify its raw cURL inline and save straight back to this collection, or open the <strong>Full Editor</strong>.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => openAddEndpointModal('curl')}
                className="btn btn-primary btn-sm text-xs"
              >
                <Terminal size={13} /> + Add Endpoint / Paste cURL
              </button>
              <button
                type="button"
                onClick={() => openImportModal(selectedCollection.id)}
                className="btn btn-secondary btn-sm text-xs"
              >
                <Upload size={13} color="var(--info)" /> Append File / Spec
              </button>
              <button
                type="button"
                onClick={() => setShowFolderModal(true)}
                className="btn btn-secondary btn-sm text-xs"
              >
                <FolderPlus size={13} color="var(--warning)" /> + Folder
              </button>
              <button
                type="button"
                onClick={() => setSharedTarget({ kind: 'collection', ...selectedCollection })}
                className="btn btn-secondary btn-sm text-xs"
              >
                <KeyRound size={13} /> Shared auth &amp; scripts
              </button>
            </div>
          </div>

          {/* In-Page Execution Bar (Environment + Optional Token Override + Run All) */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 p-2.5 sm:p-3 rounded-xl bg-[color:var(--bg-inset)] border border-[color:var(--border-color)]">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
              <div className="flex items-center gap-2 shrink-0">
                <Globe size={14} color="var(--info)" className="shrink-0" />
                <select
                  className="form-select w-full sm:w-auto text-xs py-1.5 px-2.5 sm:min-w-[170px]"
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

              <div className="flex items-center gap-2 flex-1 min-w-0">
                <Key size={14} color="var(--warning)" className="shrink-0" />
                <input
                  type="text"
                  className="form-input font-mono text-xs py-1.5 px-2.5 w-full"
                  placeholder="Optional Bearer token override for live runs..."
                  value={forceToken}
                  onChange={(e) => setForceToken(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 justify-end">
              <button
                type="button"
                onClick={() => handleRunAll(filteredRequests)}
                disabled={isRunningAll || filteredRequests.length === 0}
                className="btn btn-success btn-sm text-xs"
              >
                {isRunningAll ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
                {isRunningAll ? 'Running...' : `Run Shown (${filteredRequests.length})`}
              </button>
              <Link
                href="/collection-runner"
                className="btn btn-secondary btn-sm text-xs whitespace-nowrap"
                style={{ textDecoration: 'none' }}
              >
                Streaming &amp; CSV Runner →
              </Link>
            </div>
          </div>

          {/* Run Summary Banner */}
          {runSummary && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
              <div className="flex items-center gap-2.5 sm:gap-4 flex-wrap">
                <strong className="text-[color:var(--text-main)]">Run Summary:</strong>
                <span className="text-emerald-400 font-bold">{runSummary.passed} Passed</span>
                <span className="text-red-400 font-bold">{runSummary.failed} Failed</span>
                <span className="text-[color:var(--text-secondary)]">Pass Rate: <strong className="text-[color:var(--text-main)]">{runSummary.rate}%</strong></span>
                <span className="text-[color:var(--text-secondary)]">Duration: <strong className="text-[color:var(--text-main)]">{runSummary.durationMs}ms</strong></span>
              </div>
              {runSummary.runId && (
                <Link
                  href={`/reports?runId=${runSummary.runId}`}
                  className="btn btn-primary btn-sm text-xs w-full sm:w-auto text-center"
                  style={{ textDecoration: 'none' }}
                >
                  Open Executive Report →
                </Link>
              )}
            </div>
          )}

          {/* Folder Filter Pills */}
          {folders.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap overflow-x-auto max-w-full pb-1">
              <button
                type="button"
                onClick={() => setSelectedFolderFilter('ALL')}
                className={`btn btn-sm text-xs shrink-0 ${selectedFolderFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
              >
                All ({allRequests.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedFolderFilter('UNGROUPED')}
                className={`btn btn-sm text-xs shrink-0 ${selectedFolderFilter === 'UNGROUPED' ? 'btn-primary' : 'btn-secondary'}`}
              >
                Ungrouped ({allRequests.filter((r) => !r.folderId).length})
              </button>
              {folders.map((folder) => {
                const count = allRequests.filter((r) => r.folderId === folder.id).length;
                const active = selectedFolderFilter === folder.id;
                return (
                  <div key={folder.id} className="inline-flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedFolderFilter(folder.id)}
                      className={`btn btn-sm text-xs ${active ? 'btn-primary' : 'btn-secondary'}`}
                    >
                      📁 {folder.name} ({count})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSharedTarget({ kind: 'folder', ...folder })}
                      aria-label={`Shared auth and scripts of folder ${folder.name}`}
                      title={`Shared auth and scripts of folder ${folder.name}`}
                      className="p-1 text-[color:var(--text-dim)] hover:text-[color:var(--text-main)] transition-colors"
                    >
                      <KeyRound size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFolder(folder)}
                      title={`Delete folder ${folder.name}`}
                      className="p-1 text-[color:var(--text-dim)] hover:text-red-400 transition-colors"
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Search + HTTP Method Filter */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search size={14} className="absolute left-3 top-3 text-[color:var(--text-dim)]" />
              <input
                type="text"
                className="form-input text-xs sm:text-sm w-full"
                style={{ paddingLeft: 34 }}
                placeholder="Search endpoints by name, URL path, or method..."
                value={endpointSearchQuery}
                onChange={(e) => setEndpointSearchQuery(e.target.value)}
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-1 sm:pb-0 shrink-0">
              {['ALL', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setEndpointMethodFilter(m)}
                  className={`btn btn-sm text-xs px-2.5 py-1 shrink-0 ${
                    endpointMethodFilter === m ? 'btn-primary' : 'btn-secondary'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {/* Endpoints List */}
          {filteredRequests.length === 0 ? (
            <div className="p-8 sm:p-12 text-center rounded-xl border border-dashed border-[color:var(--border-color)] text-[color:var(--text-muted)]">
              <p className="font-bold text-sm sm:text-base">No matching endpoints in this view</p>
              <div className="flex flex-wrap justify-center gap-2 mt-3">
                <button type="button" onClick={() => openAddEndpointModal('curl')} className="btn btn-primary btn-sm text-xs">
                  <Plus size={13} /> Add Endpoint / Paste cURL
                </button>
                <button
                  type="button"
                  onClick={() => openImportModal(selectedCollection.id)}
                  className="btn btn-secondary btn-sm text-xs"
                >
                  <Upload size={13} /> Import Endpoints
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {filteredRequests.map((req: any, index: number) => {
                const result = runResults[req.id];
                const isResultOpen = !!expandedResults[req.id];
                const isCurlOpen = !!expandedCurlIds[req.id];
                const isRunningThis = runningEndpointId === req.id;
                const isSavingThisCurl = savingInlineCurlId === req.id;
                const canonicalCurl = getGeneratedCurlForReq(req);
                const currentDraftCurl = inlineCurlDrafts[req.id] ?? canonicalCurl;
                const isCurlDirty = isCurlOpen && currentDraftCurl.trim() !== canonicalCurl.trim();
                const folderName = req.folderId ? folderNameMap.get(req.folderId) : null;

                return (
                  <div
                    key={req.id}
                    role="group"
                    aria-label={req.name}
                    onDragOver={(e) => draggedId && e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (draggedId) moveRequest(draggedId, req.id);
                      setDraggedId(null);
                    }}
                    style={{ opacity: draggedId === req.id ? 0.5 : 1 }}
                    className={`p-3 sm:p-4 rounded-xl bg-[color:var(--bg-inset)] border flex flex-col gap-2.5 max-w-full overflow-hidden transition-all ${
                      isCurlOpen
                        ? 'border-indigo-500 ring-1 ring-indigo-500/30'
                        : isResultOpen
                        ? 'border-sky-500 ring-1 ring-sky-500/20'
                        : 'border-[color:var(--border-color)]'
                    }`}
                  >
                    {/* Main Endpoint Row */}
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
                        <span className="inline-flex items-center shrink-0">
                          <span draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDraggedId(req.id); }} onDragEnd={() => setDraggedId(null)} title="Drag to change the run order" className="cursor-grab text-[color:var(--text-dim)]"><GripVertical size={14} /></span>
                          <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} aria-label={`Move ${req.name} up`} disabled={index === 0} onClick={() => moveRequest(req.id, filteredRequests[index - 1]?.id)}><ArrowUp size={12} /></button>
                          <button type="button" className="icon-btn" style={{ width: 22, height: 22 }} aria-label={`Move ${req.name} down`} disabled={index === filteredRequests.length - 1} onClick={() => moveRequest(req.id, filteredRequests[index + 1]?.id)}><ArrowDown size={12} /></button>
                        </span>
                        <span className={`badge badge-${(req.method || 'GET').toLowerCase()} shrink-0`}>
                          {req.method}
                        </span>
                        {folderName && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded bg-[color:var(--bg-hover)] text-[color:var(--text-muted)] shrink-0">
                            📁 {folderName}
                          </span>
                        )}
                        <span className="font-bold text-xs sm:text-sm text-[color:var(--text-main)]">{req.name}</span>
                        <span className="font-mono text-xs text-[color:var(--text-muted)] break-all">
                          {req.url}
                        </span>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex items-center gap-1.5 flex-wrap justify-start sm:justify-end shrink-0 w-full lg:w-auto">
                        {result && (
                          <span
                            className={`badge ${
                              result.statusCode >= 200 && result.statusCode < 400
                                ? 'badge-passed'
                                : 'badge-failed'
                            } shrink-0`}
                          >
                            HTTP {result.statusCode || 'ERR'} ({result.responseTime || 0}ms)
                          </span>
                        )}

                        {/* 1. Inline Editable cURL Toggle */}
                        <button
                          type="button"
                          onClick={() => toggleInlineCurl(req)}
                          className={isCurlOpen ? 'btn btn-primary btn-sm text-xs' : 'btn btn-secondary btn-sm text-xs'}
                          title="View, edit, and save raw cURL directly inside this collection"
                        >
                          <Terminal size={12} /> {isCurlOpen ? 'Hide cURL' : 'Edit cURL'}
                        </button>

                        {/* 2. Full Request & cURL Modal Studio */}
                        <button
                          type="button"
                          onClick={() => openFullEndpointEditor(req, 'builder')}
                          className="btn btn-secondary btn-sm text-xs"
                          title="Open Full Bidirectional Request & cURL Editor Modal"
                        >
                          <Sliders size={12} color="var(--accent)" /> Builder
                        </button>

                        {/* 3. Live Run */}
                        <button
                          type="button"
                          onClick={() => handleRunSingle(req)}
                          disabled={isRunningThis || isRunningAll}
                          className="btn btn-success btn-sm text-xs"
                          title="Run this endpoint now"
                        >
                          {isRunningThis ? <RefreshCw size={12} className="animate-spin" /> : <Play size={12} />}
                          Run
                        </button>

                        {result && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedResults((prev) => ({ ...prev, [req.id]: !prev[req.id] }))
                            }
                            className="btn btn-secondary btn-sm text-xs"
                          >
                            Result {isResultOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </button>
                        )}

                        {/* 4. Open in Single Tester */}
                        <Link
                          href={`/api-testing?endpointId=${req.id}`}
                          className="btn btn-secondary btn-sm text-xs"
                          style={{ textDecoration: 'none' }}
                          title="Open in Single API Tester Studio"
                        >
                          <Send size={11} color="var(--info)" /> Tester
                        </Link>

                        {/* 5. Clone & Delete */}
                        <button
                          type="button"
                          onClick={() => handleCloneEndpoint(req)}
                          className="btn btn-secondary btn-sm p-1.5"
                          title="Duplicate Endpoint"
                        >
                          <CopyPlus size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEndpoint(req)}
                          className="btn btn-danger btn-sm p-1.5"
                          title="Delete Endpoint"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {/* INLINE EDITABLE CURL PANEL (User's Core Requested Feature!) */}
                    {isCurlOpen && (
                      <div className="p-3 sm:p-4 rounded-xl bg-[color:var(--code-bg)] border border-indigo-500/35 flex flex-col gap-2.5 max-w-full overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold text-[color:var(--accent)]">
                              ⚡ Editable Collection cURL
                            </span>
                            {isCurlDirty && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-bold">
                                Unsaved cURL edits
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleCopyText(currentDraftCurl, `curl_${req.id}`)}
                              className="btn btn-secondary btn-sm text-xs"
                            >
                              {copiedId === `curl_${req.id}` ? (
                                <Check size={12} color="var(--success)" />
                              ) : (
                                <Copy size={12} />
                              )}
                              {copiedId === `curl_${req.id}` ? 'Copied!' : 'Copy cURL'}
                            </button>
                            {isCurlDirty && (
                              <button
                                type="button"
                                onClick={() =>
                                  setInlineCurlDrafts((prev) => ({
                                    ...prev,
                                    [req.id]: canonicalCurl,
                                  }))
                                }
                                className="btn btn-secondary btn-sm text-xs"
                              >
                                <RotateCcw size={12} /> Reset
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleTestInlineCurl(req)}
                              disabled={isRunningThis}
                              className="btn btn-success btn-sm text-xs"
                            >
                              <Play size={12} /> Test Edited cURL
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveInlineCurl(req)}
                              disabled={isSavingThisCurl}
                              className="btn btn-primary btn-sm text-xs"
                            >
                              {isSavingThisCurl ? (
                                <RefreshCw size={12} className="animate-spin" />
                              ) : (
                                <Save size={12} />
                              )}
                              {isSavingThisCurl ? 'Saving...' : 'Save cURL to Collection'}
                            </button>
                          </div>
                        </div>

                        <div className="w-full max-w-full overflow-hidden">
                          <CodeEditor
                            value={currentDraftCurl}
                            onChange={(val) =>
                              setInlineCurlDrafts((prev) => ({
                                ...prev,
                                [req.id]: val,
                              }))
                            }
                            language="shell"
                            label="EDIT RAW CURL & SAVE TO POSTGRESQL"
                            minHeight="135px"
                            maxHeight="280px"
                            variables={activeVariables}
                          />
                        </div>
                      </div>
                    )}

                    {/* EXPANDABLE LIVE EXECUTION RESULT PANEL */}
                    {isResultOpen && result && (
                      <div className="p-3 sm:p-4 rounded-lg bg-[color:var(--code-bg)] border border-[color:var(--border-color)] flex flex-col gap-2.5 max-w-full overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[color:var(--border-color)] pb-2 text-xs">
                          <div className="min-w-0 break-all flex-1">
                            <strong className="text-[color:var(--text-muted)]">Executed URL: </strong>
                            <code className="text-sky-400 break-all">{result.url || req.url}</code>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span>
                              HTTP: <strong className="text-[color:var(--text-main)]">{result.statusCode}</strong>
                            </span>
                            <span>
                              Latency: <strong className="text-amber-400">{result.responseTime}ms</strong>
                            </span>
                          </div>
                        </div>

                        {result.assertions && result.assertions.length > 0 && (
                          <div className="flex flex-col gap-1">
                            {result.assertions.map((a: any, i: number) => (
                              <div
                                key={i}
                                className={`flex items-center justify-between p-1.5 px-2.5 rounded text-xs ${
                                  a.passed ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  {a.passed ? <CheckCircle2 size={13} className="shrink-0" /> : <XCircle size={13} className="shrink-0" />}
                                  <span className="truncate">{a.name || a.message}</span>
                                </span>
                                <strong className="shrink-0 text-[10.5px]">{a.passed ? 'PASSED' : 'FAILED'}</strong>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="w-full max-w-full overflow-hidden">
                          <CodeEditor
                            value={
                              typeof result.responseData?.body === 'object'
                                ? JSON.stringify(result.responseData.body, null, 2)
                                : String(result.responseData?.body || result.error || 'No response body')
                            }
                            readOnly
                            language="json"
                            label={`RESPONSE PAYLOAD (HTTP ${result.statusCode})`}
                            minHeight="120px"
                            maxHeight="260px"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Bidirectional Editable cURL & Request Studio Modal */}
      <CurlRequestEditorModal
        isOpen={Boolean(editorEndpoint)}
        onClose={() => setEditorEndpoint(null)}
        endpoint={editorEndpoint}
        collections={collections}
        initialMode={editorMode}
        onSaved={(savedReq) => {
          setInlineCurlDrafts((prev) => ({
            ...prev,
            [savedReq.id]: getGeneratedCurlForReq(savedReq),
          }));
          fetchCollections();
        }}
      />
    </div>
  );
}

export default function CollectionsPage() {
  return (
    <Suspense fallback={<div style={{ padding: '32px', color: 'var(--text-muted)' }}>Loading Collections Studio...</div>}>
      <CollectionsStudioInner />
    </Suspense>
  );
}
