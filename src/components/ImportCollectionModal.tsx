'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Upload,
  FileCode2,
  X,
  FolderPlus,
  Sparkles,
  CheckCircle2,
  RefreshCw,
  FileJson,
  Terminal,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

interface ImportCollectionModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  onImported?: (collection: any) => void;
  defaultTargetCollectionId?: string | null;
}

const SAMPLE_MULTI_CURL = `# 1. List Users
curl --location --request GET 'https://jsonplaceholder.typicode.com/users?_limit=5' \\
  --header 'Accept: application/json'

# 2. Get Single User Profile
curl --location --request GET 'https://jsonplaceholder.typicode.com/users/1' \\
  --header 'Accept: application/json'

# 3. Create Sample Post
curl --location --request POST 'https://jsonplaceholder.typicode.com/posts' \\
  --header 'Content-Type: application/json' \\
  --data-raw '{
  "title": "APIForge Automated Test",
  "body": "Created via Multi-cURL Importer",
  "userId": 1
}'`;

const SAMPLE_OPENAPI_YAML = `openapi: 3.0.3
info:
  title: E-Commerce Orders API
  version: 2.0.0
servers:
  - url: https://jsonplaceholder.typicode.com
paths:
  /posts:
    get:
      tags: [Orders]
      summary: List Recent Orders
      parameters:
        - name: userId
          in: query
          schema:
            type: integer
            example: 1
      responses:
        '200':
          description: OK
    post:
      tags: [Orders]
      summary: Submit New Order
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                title:
                  type: string
                  example: Priority Order
                userId:
                  type: integer
                  example: 1
      responses:
        '201':
          description: Created`;

export default function ImportCollectionModal({
  isOpen,
  onClose,
  onImported,
  defaultTargetCollectionId,
}: ImportCollectionModalProps) {
  const storeOpen = useAppStore((s) => s.importModalOpen);
  const storeTargetColId = useAppStore((s) => s.importModalTargetCollectionId);
  const closeStoreModal = useAppStore((s) => s.closeImportModal);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const triggerCollectionsRefresh = useAppStore((s) => s.triggerCollectionsRefresh);
  const fetchEnvironments = useAppStore((s) => s.fetchEnvironments);

  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const modalOpen = isOpen !== undefined ? isOpen : storeOpen;
  const effectiveDefaultTarget =
    defaultTargetCollectionId !== undefined ? defaultTargetCollectionId : storeTargetColId;

  const [format, setFormat] = useState<'auto' | 'postman' | 'openapi' | 'curl' | 'apiforge' | 'har' | 'insomnia' | 'http'>('auto');
  const [destinationMode, setDestinationMode] = useState<'new' | 'existing'>('new');
  const [targetCollectionId, setTargetCollectionId] = useState<string>('');
  const [collectionNameOverride, setCollectionNameOverride] = useState<string>('');
  const [createEnvFromVars, setCreateEnvFromVars] = useState<boolean>(true);
  const [rawContent, setRawContent] = useState<string>('');
  const [uploadedFilename, setUploadedFilename] = useState<string>('');
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [existingCollections, setExistingCollections] = useState<any[]>([]);
  const [extraSamples, setExtraSamples] = useState<Array<{ filename: string; sizeBytes: number }>>([]);
  const [importing, setImporting] = useState<boolean>(false);
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (!modalOpen) return;

    if (effectiveDefaultTarget) {
      setDestinationMode('existing');
      setTargetCollectionId(effectiveDefaultTarget);
    } else {
      setDestinationMode('new');
    }

    fetch(`/api/collections?workspaceId=${encodeURIComponent(activeWorkspaceId)}`)
      .then((r) => r.json())
      .then((cols) => {
        if (Array.isArray(cols)) {
          setExistingCollections(cols);
          if (!effectiveDefaultTarget && cols.length > 0 && !targetCollectionId) {
            setTargetCollectionId(cols[0].id);
          }
        }
      })
      .catch(() => {});

    fetch('/api/collections/sample')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.samples)) setExtraSamples(d.samples);
      })
      .catch(() => {});
  }, [modalOpen, effectiveDefaultTarget, activeWorkspaceId]);

  if (!modalOpen) return null;

  const handleClose = () => {
    setWarnings([]);
    if (onClose) onClose();
    else closeStoreModal();
  };

  const readDroppedOrSelectedFile = (file: File) => {
    setUploadedFilename(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = String(ev.target?.result || '');
      setRawContent(text);
      if (!collectionNameOverride && destinationMode === 'new') {
        const cleanBase = file.name.replace(/\.(json|ya?ml|sh|txt|har|http|rest)$/i, '').replace(/[_-]+/g, ' ');
        setCollectionNameOverride(cleanBase);
      }
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const f = e.dataTransfer.files?.[0];
    if (f) readDroppedOrSelectedFile(f);
  };

  const handleImportSubmit = async () => {
    if (!rawContent.trim()) {
      toast.warning('Empty Import Payload', 'Upload a file or paste a Postman/OpenAPI/cURL payload first.');
      return;
    }

    if (destinationMode === 'existing' && !targetCollectionId) {
      toast.warning('Select Target Collection', 'Choose an existing collection to append endpoints into.');
      return;
    }

    setImporting(true);
    try {
      const res = await fetch('/api/collections/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          content: rawContent,
          workspaceId: activeWorkspaceId,
          targetCollectionId: destinationMode === 'existing' ? targetCollectionId : null,
          collectionNameOverride:
            destinationMode === 'new' && collectionNameOverride.trim()
              ? collectionNameOverride.trim()
              : undefined,
          createEnvironmentFromVariables: createEnvFromVars,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error('Import Failed', data.error || 'Could not parse collection input');
        return;
      }

      const varInfo = data.variablesCount ? ` & configured ${data.variablesCount} variable(s)` : '';
      toast.success(
        destinationMode === 'existing' ? 'Endpoints Appended!' : 'Collection Imported!',
        `Imported ${data.importedCount} endpoint(s)${varInfo} (${String(data.detectedFormat).toUpperCase()}) into "${
          data.collection?.name || 'Collection'
        }".`
      );

      if (data.createdEnvironmentId) {
        useAppStore.getState().setActiveEnvironmentId(data.createdEnvironmentId);
        await fetchEnvironments(activeWorkspaceId);
      }
      triggerCollectionsRefresh();
      if (onImported && data.collection) {
        onImported(data.collection);
      }
      setRawContent('');
      setUploadedFilename('');
      setCollectionNameOverride('');
      if (data.warnings?.length) setWarnings(data.warnings);
      else handleClose();
    } catch (err: any) {
      toast.error('Import Error', err.message || 'Network error while importing');
    } finally {
      setImporting(false);
    }
  };

  const handleImportSampleFile = async (filename: string) => {
    setImporting(true);
    try {
      const res = await fetch('/api/collections/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, workspaceId: activeWorkspaceId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error('Sample Import Failed', data.error || 'Unable to import sample file');
        return;
      }
      if (data.createdEnvironmentId) {
        useAppStore.getState().setActiveEnvironmentId(data.createdEnvironmentId);
        await fetchEnvironments(activeWorkspaceId);
      }
      const sampleVarInfo = data.variablesCount ? ` & configured ${data.variablesCount} variable(s)` : '';
      toast.success(
        'Sample Collection Imported!',
        `Loaded ${data.importedCount} endpoints${sampleVarInfo} from ${filename}`
      );
      triggerCollectionsRefresh();
      if (onImported && data.collection) onImported(data.collection);
      handleClose();
    } catch (err: any) {
      toast.error('Sample Import Error', err.message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 999 }}>
      <div
        className="glass-panel"
        style={{
          width: '100%',
          maxWidth: '860px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '18px 24px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                background: 'rgba(99, 102, 241, 0.18)',
                border: '1px solid rgba(99, 102, 241, 0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent)',
              }}
            >
              <Upload size={19} />
            </div>
            <div>
              <h2 style={{ fontSize: '16px', fontWeight: 800 }}>Universal Collection Importer</h2>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Import Postman, OpenAPI or Swagger, Insomnia, HAR, .http, cURL or APIForge files
              </p>
            </div>
          </div>
          <button onClick={handleClose} className="btn btn-secondary btn-sm">
            <X size={15} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div
          style={{
            padding: '20px 24px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          {warnings.length > 0 && (
            <div className="notice" role="status">
              <strong>Imported, but check these points:</strong>
              <ul style={{ margin: '6px 0 10px 18px', listStyle: 'disc' }}>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleClose}>Done</button>
            </div>
          )}
          {/* Format Selector Pills */}
          <div>
            <label
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                color: 'var(--text-muted)',
                display: 'block',
                marginBottom: '8px',
              }}
            >
              1. Source Format
            </label>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {[
                { id: 'auto', label: '✨ Auto-Detect (Recommended)' },
                { id: 'postman', label: '📦 Postman v2.0 / v2.1' },
                { id: 'openapi', label: '📜 OpenAPI 3.x / Swagger (JSON/YAML)' },
                { id: 'curl', label: '💻 cURL / Multi-cURL Script' },
                { id: 'insomnia', label: 'Insomnia v4 export' },
                { id: 'har', label: 'HAR recording' },
                { id: 'http', label: '.http / .rest file' },
                { id: 'apiforge', label: '⚡ APIForge JSON' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormat(opt.id as any)}
                  className={format === opt.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Destination Mode: New Collection vs Existing Collection */}
          <div className="grid-cols-2">
            <div
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                padding: '12px',
              }}
            >
              <label
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-muted)',
                  display: 'block',
                  marginBottom: '8px',
                }}
              >
                2. Import Destination
              </label>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                <button
                  type="button"
                  onClick={() => setDestinationMode('new')}
                  className={destinationMode === 'new' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                  style={{ flex: 1 }}
                >
                  <FolderPlus size={13} /> New Collection
                </button>
                <button
                  type="button"
                  onClick={() => setDestinationMode('existing')}
                  disabled={existingCollections.length === 0}
                  className={
                    destinationMode === 'existing' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'
                  }
                  style={{ flex: 1 }}
                >
                  <FileCode2 size={13} /> Append to Existing
                </button>
              </div>

              {destinationMode === 'new' ? (
                <input
                  type="text"
                  className="form-input"
                  placeholder="Optional custom collection name (leave blank to use file title)"
                  value={collectionNameOverride}
                  onChange={(e) => setCollectionNameOverride(e.target.value)}
                />
              ) : (
                <select
                  className="form-select"
                  style={{ width: '100%' }}
                  value={targetCollectionId}
                  onChange={(e) => setTargetCollectionId(e.target.value)}
                >
                  {existingCollections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.requests?.length || 0} endpoints)
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Drag & Drop File Upload Box */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: `2px dashed ${dragActive ? 'var(--primary)' : 'var(--border-color)'}`,
                background: dragActive ? 'rgba(99, 102, 241, 0.12)' : 'var(--bg-inset)',
                borderRadius: '10px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                textAlign: 'center',
                gap: '6px',
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.yaml,.yml,.sh,.txt,.har,.http,.rest"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readDroppedOrSelectedFile(f);
                }}
              />
              <Upload size={22} color={uploadedFilename ? 'var(--success)' : 'var(--accent)'} />
              {uploadedFilename ? (
                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--success)' }}>
                  Loaded: {uploadedFilename} ({rawContent.length.toLocaleString()} chars)
                </div>
              ) : (
                <>
                  <div style={{ fontSize: '12.5px', fontWeight: 700 }}>
                    Click or Drag &amp; Drop Collection File
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    Supports <code>.json</code>, <code>.yaml</code>, <code>.yml</code>, <code>.sh</code>, <code>.txt</code>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Raw Text / Script Paste Box */}
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '6px',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <label
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-muted)',
                }}
              >
                3. Or Paste Raw JSON / OpenAPI YAML / cURL Commands
              </label>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    setFormat('curl');
                    setRawContent(SAMPLE_MULTI_CURL);
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  <Terminal size={12} /> Load Sample Multi-cURL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormat('openapi');
                    setRawContent(SAMPLE_OPENAPI_YAML);
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  <FileJson size={12} /> Load Sample OpenAPI YAML
                </button>
              </div>
            </div>

            <textarea
              value={rawContent}
              onChange={(e) => setRawContent(e.target.value)}
              placeholder={`Paste a Postman Collection JSON, OpenAPI 3.0 YAML/JSON, or one/many cURL commands here...\n\nExample:\ncurl --request POST 'https://api.example.com/v1/orders' \\\n  --header 'Authorization: Bearer {{token}}' \\\n  --data-raw '{"sku": "PRO-100"}'`}
              spellCheck={false}
              className="form-input font-mono"
              style={{ minHeight: '200px', lineHeight: 1.5, fontSize: '11.5px' }}
            />
          </div>

          {/* Options + Workspace Sample Files */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            {destinationMode === 'new' && (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={createEnvFromVars}
                  onChange={(e) => setCreateEnvFromVars(e.target.checked)}
                  style={{ accentColor: 'var(--primary)' }}
                />
                Automatically create an Environment if collection variables are detected
              </label>
            )}

            {extraSamples.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>
                  <Sparkles size={12} style={{ display: 'inline', marginRight: '4px' }} />
                  Local Samples:
                </span>
                {extraSamples.slice(0, 3).map((s) => (
                  <button
                    key={s.filename}
                    type="button"
                    disabled={importing}
                    onClick={() => handleImportSampleFile(s.filename)}
                    className="btn btn-secondary btn-sm"
                  >
                    {s.filename}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 24px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '10px',
            background: 'var(--bg-inset)',
          }}
        >
          <button onClick={handleClose} disabled={importing} className="btn btn-secondary">
            Cancel
          </button>
          <button onClick={handleImportSubmit} disabled={importing} className="btn btn-primary">
            {importing ? (
              <>
                <RefreshCw size={14} className="animate-spin" /> Importing...
              </>
            ) : (
              <>
                <CheckCircle2 size={14} />{' '}
                {destinationMode === 'existing' ? 'Append to Collection' : 'Import Collection'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

