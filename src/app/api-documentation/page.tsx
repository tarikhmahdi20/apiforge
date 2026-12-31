'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  Download,
  Copy,
  Check,
  Search,
  Folder,
  ExternalLink,
  Upload,
  FileCode2,
  Eye,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import { downloadFile } from '@/lib/report-downloader';
import { exportToOpenApi30 } from '@/lib/collection-exporter';
import { buildCurlFromRequest } from '@/lib/curl-parser';
import { publicRequest, splitVariables } from '@/lib/security/public-docs';
import { replaceVariables } from '@/lib/variable-replacer';

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFetchSnippet(req: any, vars: Record<string, string>, resolveVars: boolean): string {
  const apply = (s: string) => (resolveVars ? replaceVariables(s || '', vars) : s || '');
  let fullUrl = apply(req.url || '');
  const activeQuery = (Array.isArray(req.queryParams) ? req.queryParams : []).filter(
    (q: any) => q && q.enabled !== false && q.key
  );
  if (activeQuery.length > 0 && !fullUrl.includes('?')) {
    fullUrl +=
      '?' +
      activeQuery
        .map(
          (q: any) =>
            `${encodeURIComponent(apply(q.key))}=${encodeURIComponent(apply(String(q.value ?? '')))}`
        )
        .join('&');
  }

  const headersObj: Record<string, string> = {};
  (Array.isArray(req.headers) ? req.headers : [])
    .filter((h: any) => h && h.enabled !== false && h.key)
    .forEach((h: any) => {
      headersObj[apply(h.key)] = apply(String(h.value ?? ''));
    });

  if (req.auth?.type === 'bearer' && req.auth.token) {
    headersObj['Authorization'] = `Bearer ${apply(req.auth.token)}`;
  } else if (req.auth?.type === 'apiKey' && req.auth.key && req.auth.in !== 'query') {
    headersObj[apply(req.auth.key)] = apply(req.auth.value || '');
  }

  if (req.bodyType === 'json' && !headersObj['Content-Type']) {
    headersObj['Content-Type'] = 'application/json';
  }

  const opts: string[] = [`  method: '${(req.method || 'GET').toUpperCase()}'`];
  if (Object.keys(headersObj).length > 0) {
    opts.push(
      `  headers: ${JSON.stringify(headersObj, null, 4).replace(/\n/g, '\n  ')}`
    );
  }
  if (req.bodyType && req.bodyType !== 'none' && req.body) {
    const bodyResolved = apply(req.body);
    opts.push(`  body: ${JSON.stringify(bodyResolved)}`);
  }

  return `const response = await fetch(${JSON.stringify(fullUrl)}, {\n${opts.join(',\n')}\n});\nconst data = await response.json();\nconsole.log(response.status, data);`;
}

function buildPythonSnippet(req: any, vars: Record<string, string>, resolveVars: boolean): string {
  const apply = (s: string) => (resolveVars ? replaceVariables(s || '', vars) : s || '');
  const fullUrl = apply(req.url || '');
  const headersObj: Record<string, string> = {};
  (Array.isArray(req.headers) ? req.headers : [])
    .filter((h: any) => h && h.enabled !== false && h.key)
    .forEach((h: any) => {
      headersObj[apply(h.key)] = apply(String(h.value ?? ''));
    });
  if (req.auth?.type === 'bearer' && req.auth.token) {
    headersObj['Authorization'] = `Bearer ${apply(req.auth.token)}`;
  }
  const paramsObj: Record<string, string> = {};
  (Array.isArray(req.queryParams) ? req.queryParams : [])
    .filter((q: any) => q && q.enabled !== false && q.key)
    .forEach((q: any) => {
      paramsObj[apply(q.key)] = apply(String(q.value ?? ''));
    });

  const lines = [`import requests`, ``, `url = ${JSON.stringify(fullUrl)}`];
  if (Object.keys(paramsObj).length > 0) {
    lines.push(`params = ${JSON.stringify(paramsObj, null, 2)}`);
  }
  if (Object.keys(headersObj).length > 0) {
    lines.push(`headers = ${JSON.stringify(headersObj, null, 2)}`);
  }
  const args = ['url'];
  if (Object.keys(paramsObj).length > 0) args.push('params=params');
  if (Object.keys(headersObj).length > 0) args.push('headers=headers');
  if (req.bodyType && req.bodyType !== 'none' && req.body) {
    lines.push(`payload = ${JSON.stringify(apply(req.body))}`);
    args.push('data=payload');
  }
  lines.push(
    `response = requests.${(req.method || 'get').toLowerCase()}(${args.join(', ')})`,
    `print(response.status_code, response.text)`
  );
  return lines.join('\n');
}

export default function ApiDocumentationPage() {
  const {
    activeWorkspaceId,
    collectionsRefreshTick,
    getActiveEnvironment,
    openImportModal,
    environments,
    activeEnvironmentId,
  } = useAppStore();
  const { toast } = useToast();

  const [savedCollections, setSavedCollections] = useState<any[]>([]);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [snippetLang, setSnippetLang] = useState<'curl' | 'fetch' | 'python'>('curl');
  const [resolveVars, setResolveVars] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/collections?workspaceId=${encodeURIComponent(activeWorkspaceId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setSavedCollections(data);
        }
      })
      .catch(() => {});
  }, [activeWorkspaceId, collectionsRefreshTick]);

  // Documentation is made to be shared: nothing below ever sees a secret value.
  const { variables: activeVars, secrets } = useMemo(
    () => splitVariables(getActiveEnvironment()?.variables),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [environments, activeEnvironmentId, getActiveEnvironment]
  );
  const collections = useMemo(
    () => savedCollections.map((c) => ({ ...c, requests: (c.requests || []).map((r: any) => publicRequest(r, secrets)) })),
    [savedCollections, secrets]
  );

  const visibleCollections = useMemo(() => {
    const base =
      selectedCollectionId === 'ALL'
        ? collections
        : collections.filter((c) => c.id === selectedCollectionId);

    if (!searchQuery.trim()) return base;
    const q = searchQuery.toLowerCase();
    return base
      .map((col) => ({
        ...col,
        requests: (col.requests || []).filter(
          (r: any) =>
            (r.name || '').toLowerCase().includes(q) ||
            (r.url || '').toLowerCase().includes(q) ||
            (r.method || '').toLowerCase().includes(q)
        ),
      }))
      .filter((col) => (col.requests || []).length > 0);
  }, [collections, selectedCollectionId, searchQuery]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const getTargetExportCollection = () => {
    if (selectedCollectionId !== 'ALL') {
      return collections.find((c) => c.id === selectedCollectionId) || null;
    }
    if (collections.length === 1) return collections[0];
    // Merge all visible collections into a workspace specification
    return {
      name: 'APIForge Workspace API Reference',
      description: 'Unified OpenAPI 3.0 specification across workspace collections',
      folders: collections.flatMap((c) => c.folders || []),
      requests: collections.flatMap((c) => c.requests || []),
    };
  };

  const handleExportOpenApi = (format: 'yaml' | 'json') => {
    const target = getTargetExportCollection();
    if (!target || !(target.requests || []).length) {
      toast.warning('No endpoints available to export');
      return;
    }
    const content = exportToOpenApi30(target, format);
    const slug = (target.name || 'apiforge_openapi').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    downloadFile(
      `${slug}.openapi.${format}`,
      content,
      format === 'yaml' ? 'text/yaml' : 'application/json'
    );
    toast.success(`Exported OpenAPI 3.0 ${format.toUpperCase()}`);
  };

  const handleExportHtmlDocs = () => {
    if (visibleCollections.length === 0) {
      toast.warning('No collections available to export');
      return;
    }

    const docSections = visibleCollections
      .map((col) => {
        const reqBlocks = (col.requests || [])
          .map((req: any) => {
            const rawCurl = buildCurlFromRequest(req);
            const finalCurl = resolveVars ? replaceVariables(rawCurl, activeVars) : rawCurl;
            const headersList = (Array.isArray(req.headers) ? req.headers : []).filter(
              (h: any) => h && h.enabled !== false && h.key
            );
            const queryList = (Array.isArray(req.queryParams) ? req.queryParams : []).filter(
              (q: any) => q && q.enabled !== false && q.key
            );

            return `
          <div class="endpoint">
            <div class="ep-head">
              <span class="method m-${escapeHtml((req.method || 'GET').toLowerCase())}">${escapeHtml(req.method || 'GET')}</span>
              <strong>${escapeHtml(req.name || 'Unnamed Endpoint')}</strong>
              <code>${escapeHtml(resolveVars ? replaceVariables(req.url || '', activeVars) : req.url || '')}</code>
            </div>
            ${
              queryList.length > 0
                ? `<div class="sub">Query Parameters: ${queryList
                    .map((q: any) => `<code>${escapeHtml(q.key)}=${escapeHtml(String(q.value ?? ''))}</code>`)
                    .join(', ')}</div>`
                : ''
            }
            ${
              headersList.length > 0
                ? `<div class="sub">Headers: ${headersList
                    .map((h: any) => `<code>${escapeHtml(h.key)}</code>`)
                    .join(', ')}</div>`
                : ''
            }
            ${
              req.body && req.bodyType !== 'none'
                ? `<div class="sub">Request Body (${escapeHtml(req.bodyType || 'raw')}):</div><pre class="body">${escapeHtml(req.body)}</pre>`
                : ''
            }
            <div class="sub">cURL Request:</div>
            <pre class="curl">${escapeHtml(finalCurl)}</pre>
          </div>`;
          })
          .join('');

        return `
      <section class="collection">
        <h2>${escapeHtml(col.name)}</h2>
        <p class="desc">${escapeHtml(col.description || 'Enterprise API Collection')}</p>
        ${reqBlocks}
      </section>`;
      })
      .join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>APIForge — API Reference Documentation</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 40px 20px; }
    .container { max-width: 1020px; margin: 0 auto; }
    h1 { font-size: 28px; color: #0f172a; margin: 0 0 6px; }
    .meta { font-size: 13px; color: #64748b; margin-bottom: 32px; }
    .collection { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px; margin-bottom: 28px; box-shadow: 0 2px 10px rgba(15,23,42,0.04); }
    .collection h2 { margin: 0 0 4px; font-size: 20px; color: #1e293b; }
    .desc { font-size: 13px; color: #64748b; margin: 0 0 18px; }
    .endpoint { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 10px; padding: 16px; margin-bottom: 14px; }
    .ep-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; }
    .method { font-weight: 800; font-size: 11px; padding: 3px 8px; border-radius: 5px; text-transform: uppercase; background: #e0e7ff; color: #3730a3; }
    .m-get { background: #dcfce7; color: #166534; }
    .m-post { background: #dbeafe; color: #1e40af; }
    .m-put, .m-patch { background: #fef3c7; color: #92400e; }
    .m-delete { background: #fee2e2; color: #991b1b; }
    .sub { font-size: 12px; font-weight: 600; color: #475569; margin: 8px 0 4px; }
    pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; font-size: 12px; overflow-x: auto; margin: 4px 0 0; }
    pre.curl { color: #34d399; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>APIForge — Interactive API Reference</h1>
    <div class="meta">Generated on ${escapeHtml(new Date().toLocaleString())} • Collections: ${visibleCollections.length}</div>
    ${docSections}
  </div>
</body>
</html>`;

    downloadFile('apiforge_api_documentation.html', html, 'text/html');
    toast.success('Exported standalone HTML documentation');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1
            style={{
              fontSize: '22px',
              fontWeight: 800,
              color: 'var(--text-main)',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <BookOpen size={22} color="var(--accent)" /> Interactive API Documentation &amp; OpenAPI Hub
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Live-generated endpoint reference grouped by folders, multi-language SDK snippets, and one-click OpenAPI 3.0 &amp; HTML exports
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => handleExportOpenApi('yaml')}
            className="btn btn-secondary btn-sm"
          >
            <FileCode2 size={14} /> OpenAPI YAML
          </button>
          <button
            type="button"
            onClick={() => handleExportOpenApi('json')}
            className="btn btn-secondary btn-sm"
          >
            <FileCode2 size={14} /> OpenAPI JSON
          </button>
          <button type="button" onClick={handleExportHtmlDocs} className="btn btn-primary btn-sm">
            <Download size={14} /> Export HTML Docs
          </button>
        </div>
      </div>

      {/* Filter & Snippet Controls Bar */}
      <div
        className="glass-card"
        style={{
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: 1 }}>
          <select
            value={selectedCollectionId}
            onChange={(e) => setSelectedCollectionId(e.target.value)}
            className="form-input"
            style={{ width: '240px', height: '34px', fontSize: '12px' }}
          >
            <option value="ALL">All Workspace Collections ({collections.length})</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.requests?.length || 0})
              </option>
            ))}
          </select>

          <div style={{ position: 'relative', flex: 1, minWidth: '200px', maxWidth: '340px' }}>
            <Search
              size={14}
              color="var(--text-dim)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search endpoints by name, method, or URL..."
              className="form-input"
              style={{ paddingLeft: '32px', height: '34px', fontSize: '12px' }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <label
            title="Secret variables are never filled in: they stay as {{name}} here and in exports"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={resolveVars}
              onChange={(e) => setResolveVars(e.target.checked)}
              style={{ accentColor: 'var(--primary)' }}
            />
            <Eye size={13} color="var(--accent)" /> Resolve Active Env <code>{'{{vars}}'}</code>
          </label>

          <div
            style={{
              display: 'flex',
              background: 'var(--code-bg)',
              borderRadius: '8px',
              padding: '3px',
              border: '1px solid var(--border-color)',
            }}
          >
            {(['curl', 'fetch', 'python'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setSnippetLang(lang)}
                style={{
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: 700,
                  borderRadius: '6px',
                  border: 'none',
                  cursor: 'pointer',
                  background: snippetLang === lang ? 'var(--primary)' : 'transparent',
                  color: snippetLang === lang ? 'white' : 'var(--text-muted)',
                }}
              >
                {lang === 'curl' ? 'cURL' : lang === 'fetch' ? 'JS Fetch' : 'Python'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Empty State */}
      {visibleCollections.length === 0 ? (
        <div className="glass-card" style={{ padding: '48px 24px', textAlign: 'center' }}>
          <BookOpen size={36} color="var(--text-dim)" style={{ margin: '0 auto 12px' }} />
          <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '6px' }}>
            No API Endpoints Found
          </h3>
          <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '16px' }}>
            Import a Postman, OpenAPI/Swagger, or cURL collection to auto-generate interactive documentation.
          </p>
          <button
            type="button"
            onClick={() => openImportModal(null)}
            className="btn btn-primary btn-sm"
          >
            <Upload size={14} /> Import Collection
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {visibleCollections.map((col) => {
            const folders: any[] = col.folders || [];
            const requests: any[] = col.requests || [];
            const folderIds = new Set(folders.map((f) => f.id));

            const groupedSections = [
              ...folders.map((folder) => ({
                id: folder.id,
                title: folder.name,
                isFolder: true,
                items: requests.filter((r) => r.folderId === folder.id),
              })),
              {
                id: '__root__',
                title: folders.length > 0 ? 'Root / Ungrouped Endpoints' : 'Endpoints',
                isFolder: false,
                items: requests.filter((r) => !r.folderId || !folderIds.has(r.folderId)),
              },
            ].filter((sec) => sec.items.length > 0);

            return (
              <div key={col.id} className="glass-card" style={{ padding: '24px' }}>
                <div
                  style={{
                    borderBottom: '1px solid var(--border-color)',
                    paddingBottom: '14px',
                    marginBottom: '18px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                  }}
                >
                  <div>
                    <h2 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--text-main)' }}>{col.name}</h2>
                    {col.description && (
                      <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '4px' }}>
                        {col.description}
                      </p>
                    )}
                  </div>
                  <span style={{ fontSize: '11.5px', color: 'var(--accent)', fontWeight: 700 }}>
                    {requests.length} endpoint{requests.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  {groupedSections.map((sec) => (
                    <div key={sec.id} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {sec.isFolder && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '13px',
                            fontWeight: 700,
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Folder size={15} color="var(--warning)" /> {sec.title} ({sec.items.length})
                        </div>
                      )}

                      {sec.items.map((req: any) => {
                        const rawSnippet =
                          snippetLang === 'curl'
                            ? buildCurlFromRequest(req)
                            : snippetLang === 'fetch'
                            ? buildFetchSnippet(req, activeVars, resolveVars)
                            : buildPythonSnippet(req, activeVars, resolveVars);

                        const finalSnippet =
                          snippetLang === 'curl' && resolveVars
                            ? replaceVariables(rawSnippet, activeVars)
                            : rawSnippet;

                        const displayUrl = resolveVars
                          ? replaceVariables(req.url || '', activeVars)
                          : req.url || '';

                        const activeHeaders = (Array.isArray(req.headers) ? req.headers : []).filter(
                          (h: any) => h && h.enabled !== false && h.key
                        );
                        const activeParams = (Array.isArray(req.queryParams)
                          ? req.queryParams
                          : []
                        ).filter((q: any) => q && q.enabled !== false && q.key);

                        const methodUpper = (req.method || 'GET').toUpperCase();
                        const badgeClass =
                          methodUpper === 'GET'
                            ? 'badge-get'
                            : methodUpper === 'POST'
                            ? 'badge-post'
                            : methodUpper === 'DELETE'
                            ? 'badge-delete'
                            : 'badge-put';

                        return (
                          <div
                            key={req.id}
                            style={{
                              background: 'var(--code-bg)',
                              padding: '16px',
                              borderRadius: '12px',
                              border: '1px solid var(--border-color)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '12px',
                            }}
                          >
                            {/* Top Row */}
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '10px',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                <span className={`badge ${badgeClass}`}>{methodUpper}</span>
                                <span style={{ fontWeight: 700, fontSize: '14px', color: 'var(--text-main)' }}>
                                  {req.name}
                                </span>
                                {req.auth?.type && req.auth.type !== 'none' && (
                                  <span
                                    style={{
                                      fontSize: '10px',
                                      padding: '2px 7px',
                                      borderRadius: '6px',
                                      background: 'rgba(168, 85, 247, 0.16)',
                                      color: 'var(--purple)',
                                      fontWeight: 700,
                                    }}
                                  >
                                    Auth: {String(req.auth.type).toUpperCase()}
                                  </span>
                                )}
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <code style={{ fontSize: '12px', color: 'var(--accent)', wordBreak: 'break-all' }}>
                                  {displayUrl}
                                </code>
                                <Link
                                  href={`/api-testing?endpointId=${encodeURIComponent(req.id)}`}
                                  className="btn btn-secondary btn-sm"
                                  style={{ fontSize: '11px', padding: '3px 8px' }}
                                >
                                  <ExternalLink size={12} /> Try It
                                </Link>
                              </div>
                            </div>

                            {/* Metadata Tables (Query Params & Headers & Body) */}
                            {(activeParams.length > 0 ||
                              activeHeaders.length > 0 ||
                              (req.body && req.bodyType !== 'none')) && (
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                                  gap: '12px',
                                }}
                              >
                                {activeParams.length > 0 && (
                                  <div
                                    style={{
                                      background: 'var(--code-bg)',
                                      border: '1px solid var(--border-color)',
                                      borderRadius: '8px',
                                      padding: '10px',
                                    }}
                                  >
                                    <div
                                      style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        color: 'var(--text-muted)',
                                        marginBottom: '6px',
                                      }}
                                    >
                                      Query Parameters ({activeParams.length})
                                    </div>
                                    {activeParams.map((p: any, idx: number) => (
                                      <div
                                        key={idx}
                                        className="font-mono"
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          fontSize: '11px',
                                          padding: '2px 0',
                                          borderBottom:
                                            idx < activeParams.length - 1 ? '1px solid var(--border-color)' : 'none',
                                        }}
                                      >
                                        <span style={{ color: 'var(--info)' }}>{p.key}</span>
                                        <span style={{ color: 'var(--text-secondary)' }}>
                                          {resolveVars
                                            ? replaceVariables(String(p.value ?? ''), activeVars)
                                            : String(p.value ?? '')}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {activeHeaders.length > 0 && (
                                  <div
                                    style={{
                                      background: 'var(--code-bg)',
                                      border: '1px solid var(--border-color)',
                                      borderRadius: '8px',
                                      padding: '10px',
                                    }}
                                  >
                                    <div
                                      style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        color: 'var(--text-muted)',
                                        marginBottom: '6px',
                                      }}
                                    >
                                      Headers ({activeHeaders.length})
                                    </div>
                                    {activeHeaders.map((h: any, idx: number) => (
                                      <div
                                        key={idx}
                                        className="font-mono"
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          gap: '8px',
                                          fontSize: '11px',
                                          padding: '2px 0',
                                          borderBottom:
                                            idx < activeHeaders.length - 1 ? '1px solid var(--border-color)' : 'none',
                                        }}
                                      >
                                        <span style={{ color: 'var(--accent)' }}>{h.key}</span>
                                        <span
                                          style={{
                                            color: 'var(--text-secondary)',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          {resolveVars
                                            ? replaceVariables(String(h.value ?? ''), activeVars)
                                            : String(h.value ?? '')}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {req.body && req.bodyType !== 'none' && (
                              <div
                                style={{
                                  background: 'var(--code-bg)',
                                  border: '1px solid var(--border-color)',
                                  borderRadius: '8px',
                                  padding: '10px 12px',
                                }}
                              >
                                <div
                                  style={{
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    color: 'var(--text-muted)',
                                    marginBottom: '4px',
                                  }}
                                >
                                  Request Body ({req.bodyType || 'json'})
                                </div>
                                <pre
                                  className="font-mono"
                                  style={{
                                    fontSize: '11.5px',
                                    color: 'var(--text-secondary)',
                                    margin: 0,
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word',
                                  }}
                                >
                                  {resolveVars
                                    ? replaceVariables(req.body, activeVars)
                                    : req.body}
                                </pre>
                              </div>
                            )}

                            {/* Code Snippet Block */}
                            <div
                              style={{
                                background: 'var(--bg-inset)',
                                padding: '10px 14px',
                                borderRadius: '8px',
                                border: '1px solid var(--border-color)',
                                position: 'relative',
                              }}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  marginBottom: '6px',
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: '10.5px',
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    color: 'var(--text-dim)',
                                  }}
                                >
                                  {snippetLang === 'curl'
                                    ? 'cURL Command'
                                    : snippetLang === 'fetch'
                                    ? 'JavaScript Fetch'
                                    : 'Python Requests'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(req.id, finalSnippet)}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: copiedId === req.id ? 'var(--success)' : 'var(--text-muted)',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                  }}
                                >
                                  {copiedId === req.id ? <Check size={13} /> : <Copy size={13} />}
                                  {copiedId === req.id ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                              <pre
                                className="font-mono"
                                style={{
                                  margin: 0,
                                  fontSize: '11.5px',
                                  color: 'var(--success)',
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-all',
                                  lineHeight: 1.5,
                                }}
                              >
                                {finalSnippet}
                              </pre>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
