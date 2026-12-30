'use client';

import React, { useState, useMemo } from 'react';
import {
  Database,
  Sparkles,
  Sliders,
  Plus,
  Trash2,
  RotateCcw,
  Search,
  X,
  ChevronDown,
  ChevronRight,
  Columns,
  Eye,
  AlertCircle
} from 'lucide-react';

export interface ConfigItem {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
  count: number;
  type?: 'header' | 'query' | 'path';
  isCustom?: boolean;
}

export function extractHeadersFromCollection(col: any): ConfigItem[] {
  if (!col || !Array.isArray(col.requests)) return [];
  const map = new Map<string, { key: string; value: string; count: number; desc: string }>();

  for (const req of col.requests) {
    if (Array.isArray(req.headers)) {
      for (const h of req.headers) {
        if (h && typeof h.key === 'string' && h.key.trim()) {
          const rawKey = h.key.trim();
          const lower = rawKey.toLowerCase();
          const existing = map.get(lower);
          if (!existing) {
            map.set(lower, {
              key: rawKey,
              value: h.value ?? '',
              count: 1,
              desc: h.description || '',
            });
          } else {
            existing.count += 1;
            if (!existing.value && h.value) {
              existing.value = h.value;
            }
          }
        }
      }
    }
  }

  return Array.from(map.values()).map((item, idx) => ({
    id: `hdr-${idx}-${item.key}`,
    key: item.key,
    value: item.value,
    enabled: true,
    description: item.desc,
    count: item.count,
    type: 'header',
    isCustom: false,
  }));
}

export function extractParamsFromCollection(col: any): ConfigItem[] {
  if (!col || !Array.isArray(col.requests)) return [];
  const map = new Map<string, { key: string; value: string; count: number; desc: string; type: 'query' | 'path' }>();

  for (const req of col.requests) {
    // 1. From collection queryParams array
    if (Array.isArray(req.queryParams)) {
      for (const q of req.queryParams) {
        if (q && typeof q.key === 'string' && q.key.trim()) {
          const rawKey = q.key.trim();
          const lower = rawKey.toLowerCase();
          const existing = map.get(lower);
          if (!existing) {
            map.set(lower, {
              key: rawKey,
              value: q.value ?? '',
              count: 1,
              desc: q.description || 'Collection Query Parameter',
              type: 'query',
            });
          } else {
            existing.count += 1;
            if (!existing.value && q.value) {
              existing.value = q.value;
            }
          }
        }
      }
    }

    // 2. From URL query string (?key=val&...)
    if (typeof req.url === 'string' && req.url.includes('?')) {
      try {
        const u = new URL(req.url.startsWith('http') ? req.url : `http://dummy.internal/${req.url}`);
        u.searchParams.forEach((val, key) => {
          if (key.trim()) {
            const rawKey = key.trim();
            const lower = rawKey.toLowerCase();
            const existing = map.get(lower);
            if (!existing) {
              map.set(lower, {
                key: rawKey,
                value: val ?? '',
                count: 1,
                desc: 'Extracted from URL query string',
                type: 'query',
              });
            } else {
              existing.count += 1;
              if (!existing.value && val) {
                existing.value = val;
              }
            }
          }
        });
      } catch {
        const queryPart = req.url.split('?')[1] || '';
        const pairs = queryPart.split('&');
        for (const pair of pairs) {
          const [rawK, rawV] = pair.split('=');
          if (rawK && rawK.trim()) {
            const k = decodeURIComponent(rawK.trim());
            const v = rawV !== undefined ? decodeURIComponent(rawV.trim()) : '';
            const lower = k.toLowerCase();
            const existing = map.get(lower);
            if (!existing) {
              map.set(lower, { key: k, value: v, count: 1, desc: 'URL query parameter', type: 'query' });
            } else {
              existing.count += 1;
              if (!existing.value && v) existing.value = v;
            }
          }
        }
      }
    }

    // 3. Path variables (excluding port like :5500)
    if (typeof req.url === 'string') {
      const urlWithoutHost = req.url.replace(/^https?:\/\/[^\/]+/, '');
      const pathVarMatches = urlWithoutHost.match(/\{([a-zA-Z0-9_-]+)\}|:([a-zA-Z_][a-zA-Z0-9_-]*)/g);
      if (pathVarMatches) {
        for (const m of pathVarMatches) {
          const cleanKey = m.replace(/[\{\}:]/g, '');
          const lower = cleanKey.toLowerCase();
          const existing = map.get(lower);
          if (!existing) {
            map.set(lower, {
              key: cleanKey,
              value: '',
              count: 1,
              desc: `Path variable ${m}`,
              type: 'path',
            });
          } else {
            existing.count += 1;
          }
        }
      }
    }
  }

  return Array.from(map.values()).map((item, idx) => ({
    id: `prm-${idx}-${item.key}`,
    key: item.key,
    value: item.value,
    enabled: true,
    description: item.desc,
    count: item.count,
    type: item.type,
    isCustom: false,
  }));
}

interface CollectionStudioPanelProps {
  role: 'BASELINE' | 'TARGET';
  collection: any;
  headers: ConfigItem[];
  params: ConfigItem[];
  isModified: boolean;
  onUpdateHeader: (id: string, field: 'key' | 'value' | 'enabled', val: any) => void;
  onDeleteHeader: (id: string) => void;
  onAddHeader: () => void;
  onUpdateParam: (id: string, field: 'key' | 'value' | 'enabled', val: any) => void;
  onDeleteParam: (id: string) => void;
  onAddParam: () => void;
  onResetDefaults: () => void;
  quickPresets?: Array<{ label: string; key: string; value: string; isParam?: boolean }>;
  onEditEndpoint?: (endpoint: any, collectionId: string) => void;
}

function CollectionStudioPanel({
  role,
  collection,
  headers,
  params,
  isModified,
  onUpdateHeader,
  onDeleteHeader,
  onAddHeader,
  onUpdateParam,
  onDeleteParam,
  onAddParam,
  onResetDefaults,
  quickPresets = [],
  onEditEndpoint,
}: CollectionStudioPanelProps) {
  const [subTab, setSubTab] = useState<'HEADERS' | 'PARAMS' | 'ENDPOINTS'>('HEADERS');
  const [search, setSearch] = useState('');
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>(
    collection?.requests?.[0]?.id || ''
  );

  const isBaseline = role === 'BASELINE';
  const themeColor = isBaseline ? 'var(--info)' : 'var(--success)';
  const themeBgLight = isBaseline ? 'rgba(56, 189, 248, 0.12)' : 'rgba(52, 211, 153, 0.12)';
  const themeBorder = isBaseline ? 'rgba(56, 189, 248, 0.35)' : 'rgba(52, 211, 153, 0.35)';

  const activeHeadersCount = headers.filter((h) => h.enabled && h.key.trim()).length;
  const activeParamsCount = params.filter((p) => p.enabled && p.key.trim()).length;

  const filteredHeaders = useMemo(() => {
    if (!search.trim()) return headers;
    const q = search.toLowerCase();
    return headers.filter(
      (h) => h.key.toLowerCase().includes(q) || h.value.toLowerCase().includes(q)
    );
  }, [headers, search]);

  const filteredParams = useMemo(() => {
    if (!search.trim()) return params;
    const q = search.toLowerCase();
    return params.filter(
      (p) => p.key.toLowerCase().includes(q) || p.value.toLowerCase().includes(q)
    );
  }, [params, search]);

  const selectedEndpoint = useMemo(() => {
    if (!collection?.requests) return null;
    return collection.requests.find((r: any) => r.id === selectedEndpointId) || collection.requests[0];
  }, [collection, selectedEndpointId]);

  return (
    <div
      style={{
        background: 'var(--bg-inset)',
        border: `1px solid ${themeBorder}`,
        borderRadius: '14px',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Panel Top Header Bar */}
      <div
        style={{
          padding: '12px 16px',
          background: isBaseline
            ? 'linear-gradient(90deg, rgba(30, 58, 138, 0.4) 0%, var(--bg-inset) 100%)'
            : 'linear-gradient(90deg, rgba(6, 78, 59, 0.4) 0%, var(--bg-inset) 100%)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              background: themeBgLight,
              border: `1px solid ${themeBorder}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: themeColor,
            }}
          >
            {isBaseline ? <Database size={15} /> : <Sparkles size={15} />}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  color: themeColor,
                  letterSpacing: '0.5px',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  background: themeBgLight,
                }}
              >
                {isBaseline ? 'Baseline (Source of Truth)' : 'Target Collection'}
              </span>
              {isModified && (
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    color: 'var(--warning)',
                    background: 'rgba(245, 158, 11, 0.15)',
                    padding: '1px 6px',
                    borderRadius: '4px',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  ● Custom Modified
                </span>
              )}
            </div>
            <h3 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-main)', margin: '2px 0 0 0' }}>
              {collection?.name || 'Selected Collection'}
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500, marginLeft: '8px' }}>
                ({collection?.requests?.length || 0} reqs)
              </span>
            </h3>
          </div>
        </div>

        {/* Panel Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {isModified && (
            <button
              type="button"
              onClick={onResetDefaults}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '10px', padding: '3px 8px', color: 'var(--warning)', display: 'flex', alignItems: 'center', gap: '4px' }}
              title="Reset this collection to original defaults"
            >
              <RotateCcw size={11} /> Reset Defaults
            </button>
          )}

          {subTab === 'HEADERS' && (
            <button
              type="button"
              onClick={onAddHeader}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '11px', padding: '4px 10px', color: themeColor, borderColor: themeBorder, display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              <Plus size={13} /> Add Header
            </button>
          )}

          {subTab === 'PARAMS' && (
            <button
              type="button"
              onClick={onAddParam}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '11px', padding: '4px 10px', color: themeColor, borderColor: themeBorder, display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              <Plus size={13} /> Add Parameter
            </button>
          )}
        </div>
      </div>

      {/* Sub Tabs Bar & Search Filter */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 14px',
          background: 'var(--bg-inset)',
          borderBottom: '1px solid var(--border-color)',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: '4px' }}>
          <button
            type="button"
            onClick={() => setSubTab('HEADERS')}
            style={{
              padding: '5px 12px',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'HEADERS' ? `1px solid ${themeBorder}` : '1px solid transparent',
              background: subTab === 'HEADERS' ? themeBgLight : 'transparent',
              color: subTab === 'HEADERS' ? themeColor : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
            }}
          >
            <span>Headers</span>
            <span
              style={{
                fontSize: '10px',
                padding: '1px 5px',
                borderRadius: '10px',
                background: subTab === 'HEADERS' ? themeColor : 'var(--border-color)',
                color: subTab === 'HEADERS' ? 'var(--bg-inset)' : 'var(--text-secondary)',
                fontWeight: 800,
              }}
            >
              {activeHeadersCount}/{headers.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('PARAMS')}
            style={{
              padding: '5px 12px',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'PARAMS' ? `1px solid ${themeBorder}` : '1px solid transparent',
              background: subTab === 'PARAMS' ? themeBgLight : 'transparent',
              color: subTab === 'PARAMS' ? themeColor : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
            }}
          >
            <span>Parameters</span>
            <span
              style={{
                fontSize: '10px',
                padding: '1px 5px',
                borderRadius: '10px',
                background: subTab === 'PARAMS' ? themeColor : 'var(--border-color)',
                color: subTab === 'PARAMS' ? 'var(--bg-inset)' : 'var(--text-secondary)',
                fontWeight: 800,
              }}
            >
              {activeParamsCount}/{params.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('ENDPOINTS')}
            style={{
              padding: '5px 12px',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'ENDPOINTS' ? `1px solid ${themeBorder}` : '1px solid transparent',
              background: subTab === 'ENDPOINTS' ? themeBgLight : 'transparent',
              color: subTab === 'ENDPOINTS' ? themeColor : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
            }}
          >
            <Eye size={12} />
            <span>Endpoint Inspector</span>
          </button>
        </div>

        {/* Search input for quick filtering */}
        {subTab !== 'ENDPOINTS' && (
          <div style={{ position: 'relative', width: '180px' }}>
            <Search
              size={12}
              color="var(--text-dim)"
              style={{ position: 'absolute', left: '8px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Filter ${subTab === 'HEADERS' ? 'headers' : 'parameters'}...`}
              style={{
                width: '100%',
                height: '26px',
                padding: '2px 8px 2px 26px',
                fontSize: '11px',
                background: 'var(--code-bg)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                color: 'var(--text-secondary)',
                outline: 'none',
              }}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                style={{
                  position: 'absolute',
                  right: '6px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-dim)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                <X size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quick Preset Pills */}
      {quickPresets.length > 0 && subTab !== 'ENDPOINTS' && (
        <div
          style={{
            padding: '6px 14px',
            background: 'var(--bg-inset)',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>Quick Add:</span>
          {quickPresets.map((qp, qIdx) => (
            <button
              key={qIdx}
              type="button"
              onClick={() => {
                if (qp.isParam) {
                  onUpdateParam(qp.key, 'value', qp.value);
                } else {
                  // Add header if not present
                  const found = headers.find((h) => h.key.toLowerCase() === qp.key.toLowerCase());
                  if (found) {
                    onUpdateHeader(found.id, 'value', qp.value);
                    onUpdateHeader(found.id, 'enabled', true);
                  } else {
                    onAddHeader();
                  }
                }
              }}
              style={{
                fontSize: '10px',
                background: 'var(--border-color)',
                border: '1px solid var(--border-color)',
                color: themeColor,
                padding: '2px 8px',
                borderRadius: '4px',
                cursor: 'pointer',
              }}
            >
              + {qp.label}
            </button>
          ))}
        </div>
      )}

      {/* Main Content Area */}
      <div style={{ flex: 1, padding: '10px 14px', maxHeight: '340px', overflowY: 'auto' }}>
        {/* HEADERS TAB */}
        {subTab === 'HEADERS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {filteredHeaders.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
                {search ? 'No matching headers found.' : 'No headers found in this collection. Click "+ Add Header" to define one.'}
              </div>
            ) : (
              filteredHeaders.map((h) => (
                <div
                  key={h.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '26px 1.4fr 2fr 85px 28px',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    background: h.enabled ? 'var(--code-bg)' : 'var(--bg-inset)',
                    border: '1px solid var(--border-color)',
                    opacity: h.enabled ? 1 : 0.55,
                    transition: 'all 0.15s ease',
                  }}
                >
                  {/* Enable checkbox */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <input
                      type="checkbox"
                      checked={h.enabled}
                      onChange={(e) => onUpdateHeader(h.id, 'enabled', e.target.checked)}
                      style={{ accentColor: themeColor, cursor: 'pointer', width: '14px', height: '14px' }}
                      title={h.enabled ? 'Enabled - Click to disable' : 'Disabled - Click to enable'}
                    />
                  </div>

                  {/* Header Key */}
                  <div>
                    <input
                      type="text"
                      value={h.key}
                      onChange={(e) => onUpdateHeader(h.id, 'key', e.target.value)}
                      placeholder="Header Key (e.g. Host, Accept)"
                      className="font-mono"
                      style={{
                        width: '100%',
                        background: 'transparent',
                        border: 'none',
                        color: h.enabled ? 'var(--text-main)' : 'var(--text-muted)',
                        fontSize: '11px',
                        fontWeight: 600,
                        outline: 'none',
                      }}
                    />
                  </div>

                  {/* Header Value */}
                  <div>
                    <input
                      type="text"
                      value={h.value}
                      onChange={(e) => onUpdateHeader(h.id, 'value', e.target.value)}
                      placeholder="Value"
                      className="font-mono"
                      style={{
                        width: '100%',
                        background: 'transparent',
                        border: 'none',
                        color: themeColor,
                        fontSize: '11px',
                        outline: 'none',
                      }}
                    />
                  </div>

                  {/* Usage count badge */}
                  <div>
                    <span
                      style={{
                        fontSize: '9px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: 'var(--bg-inset)',
                        color: 'var(--text-muted)',
                        border: '1px solid var(--border-color)',
                        display: 'block',
                        textAlign: 'center',
                        whiteSpace: 'nowrap',
                      }}
                      title={`Used across ${h.count} requests in this collection`}
                    >
                      {h.count ? `${h.count} reqs` : 'Custom'}
                    </span>
                  </div>

                  {/* Delete button */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <button
                      type="button"
                      onClick={() => onDeleteHeader(h.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-dim)',
                        cursor: 'pointer',
                        padding: '2px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      title="Remove Header"
                    >
                      <Trash2 size={13} onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--danger)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-dim)')} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* PARAMS TAB */}
        {subTab === 'PARAMS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {filteredParams.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
                {search ? 'No matching parameters found.' : 'No parameters found in this collection. Click "+ Add Parameter" to add one.'}
              </div>
            ) : (
              filteredParams.map((p) => (
                <div
                  key={p.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '26px 1.4fr 2fr 85px 28px',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    background: p.enabled ? 'var(--code-bg)' : 'var(--bg-inset)',
                    border: '1px solid var(--border-color)',
                    opacity: p.enabled ? 1 : 0.55,
                    transition: 'all 0.15s ease',
                  }}
                >
                  {/* Enable checkbox */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={(e) => onUpdateParam(p.id, 'enabled', e.target.checked)}
                      style={{ accentColor: themeColor, cursor: 'pointer', width: '14px', height: '14px' }}
                      title={p.enabled ? 'Enabled - Click to disable' : 'Disabled - Click to enable'}
                    />
                  </div>

                  {/* Param Key */}
                  <div>
                    <input
                      type="text"
                      value={p.key}
                      onChange={(e) => onUpdateParam(p.id, 'key', e.target.value)}
                      placeholder="Param Name (e.g. token, lang)"
                      className="font-mono"
                      style={{
                        width: '100%',
                        background: 'transparent',
                        border: 'none',
                        color: p.enabled ? 'var(--text-main)' : 'var(--text-muted)',
                        fontSize: '11px',
                        fontWeight: 600,
                        outline: 'none',
                      }}
                    />
                  </div>

                  {/* Param Value */}
                  <div>
                    <input
                      type="text"
                      value={p.value}
                      onChange={(e) => onUpdateParam(p.id, 'value', e.target.value)}
                      placeholder="Value"
                      className="font-mono"
                      style={{
                        width: '100%',
                        background: 'transparent',
                        border: 'none',
                        color: themeColor,
                        fontSize: '11px',
                        outline: 'none',
                      }}
                    />
                  </div>

                  {/* Usage count badge & type */}
                  <div>
                    <span
                      style={{
                        fontSize: '9px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: 'var(--bg-inset)',
                        color: 'var(--text-muted)',
                        border: '1px solid var(--border-color)',
                        display: 'block',
                        textAlign: 'center',
                        whiteSpace: 'nowrap',
                      }}
                      title={p.type === 'path' ? 'Path Variable' : 'Query Parameter'}
                    >
                      {p.type === 'path' ? 'Path Var' : `${p.count || 1} reqs`}
                    </span>
                  </div>

                  {/* Delete button */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <button
                      type="button"
                      onClick={() => onDeleteParam(p.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-dim)',
                        cursor: 'pointer',
                        padding: '2px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      title="Remove Parameter"
                    >
                      <Trash2 size={13} onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--danger)')} onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-dim)')} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ENDPOINTS INSPECTOR TAB */}
        {subTab === 'ENDPOINTS' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {/* Endpoint Selector Dropdown */}
            <div>
              <label style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                Select Endpoint from {collection?.name}:
              </label>
              <select
                value={selectedEndpointId}
                onChange={(e) => setSelectedEndpointId(e.target.value)}
                className="form-select"
                style={{ width: '100%', height: '32px', fontSize: '11px', padding: '4px 8px' }}
              >
                {collection?.requests?.map((r: any) => (
                  <option key={r.id} value={r.id}>
                    [{r.method}] {r.name}
                  </option>
                ))}
              </select>
            </div>

            {selectedEndpoint ? (
              <div
                style={{
                  background: 'var(--code-bg)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className={`badge badge-${selectedEndpoint.method.toLowerCase()}`} style={{ fontSize: '10px' }}>
                      {selectedEndpoint.method}
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-main)' }}>{selectedEndpoint.name}</span>
                  </div>
                  {onEditEndpoint && collection?.id && !collection.isTemporary && (
                    <button
                      type="button"
                      onClick={() => onEditEndpoint(selectedEndpoint, collection.id)}
                      className="btn btn-primary btn-sm"
                      style={{ fontSize: '10.5px', padding: '3px 8px' }}
                    >
                      ✏️ Edit cURL &amp; Save
                    </button>
                  )}
                </div>

                <div
                  className="font-mono"
                  style={{
                    fontSize: '10px',
                    color: themeColor,
                    wordBreak: 'break-all',
                    background: 'var(--code-bg)',
                    padding: '6px 8px',
                    borderRadius: '6px',
                    border: '1px solid rgba(255,255,255,0.05)',
                  }}
                >
                  {selectedEndpoint.url}
                </div>

                {/* Headers present in this request */}
                <div style={{ marginTop: '4px' }}>
                  <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
                    Request Specific Headers ({selectedEndpoint.headers?.length || 0}):
                  </span>
                  {Array.isArray(selectedEndpoint.headers) && selectedEndpoint.headers.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      {selectedEndpoint.headers.map((h: any, idx: number) => (
                        <div
                          key={idx}
                          className="font-mono"
                          style={{
                            fontSize: '10px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            padding: '3px 6px',
                            background: 'var(--bg-inset)',
                            borderRadius: '4px',
                          }}
                        >
                          <span style={{ color: 'var(--text-secondary)' }}>{h.key}:</span>
                          <span style={{ color: themeColor, maxWidth: '60%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {h.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span style={{ fontSize: '10px', color: 'var(--text-dim)', fontStyle: 'italic' }}>
                      No headers directly defined on this request. Universal/collection headers will apply.
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
                No endpoints in this collection.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Info */}
      <div
        style={{
          padding: '6px 14px',
          background: 'var(--bg-inset)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '10px',
          color: 'var(--text-dim)',
        }}
      >
        <span>
          {isBaseline ? 'Baseline Source of Truth' : 'Target API Service'} &bull; {headers.length} Headers &bull; {params.length} Parameters
        </span>
        <span style={{ color: themeColor }}>
          {subTab === 'HEADERS' ? `${activeHeadersCount} Active Headers` : subTab === 'PARAMS' ? `${activeParamsCount} Active Parameters` : 'Endpoint Inspector'}
        </span>
      </div>
    </div>
  );
}

interface CollectionConfigStudioProps {
  collections: any[];
  baselineId: string;
  targetIds: string[];
  baselineHeaders: ConfigItem[];
  baselineParams: ConfigItem[];
  baselineModified: boolean;
  onUpdateBaselineHeader: (id: string, field: 'key' | 'value' | 'enabled', val: any) => void;
  onDeleteBaselineHeader: (id: string) => void;
  onAddBaselineHeader: () => void;
  onUpdateBaselineParam: (id: string, field: 'key' | 'value' | 'enabled', val: any) => void;
  onDeleteBaselineParam: (id: string) => void;
  onAddBaselineParam: () => void;
  onResetBaselineDefaults: () => void;

  targetHeadersMap: Record<string, ConfigItem[]>;
  targetParamsMap: Record<string, ConfigItem[]>;
  targetModifiedMap: Record<string, boolean>;
  onUpdateTargetHeader: (colId: string, id: string, field: 'key' | 'value' | 'enabled', val: any) => void;
  onDeleteTargetHeader: (colId: string, id: string) => void;
  onAddTargetHeader: (colId: string) => void;
  onUpdateTargetParam: (colId: string, id: string, field: 'key' | 'value' | 'enabled', val: any) => void;
  onDeleteTargetParam: (colId: string, id: string) => void;
  onAddTargetParam: (colId: string) => void;
  onResetTargetDefaults: (colId: string) => void;
  onEditEndpoint?: (endpoint: any, collectionId: string) => void;
}

export function CollectionConfigStudio({
  collections,
  baselineId,
  targetIds,
  baselineHeaders,
  baselineParams,
  baselineModified,
  onUpdateBaselineHeader,
  onDeleteBaselineHeader,
  onAddBaselineHeader,
  onUpdateBaselineParam,
  onDeleteBaselineParam,
  onAddBaselineParam,
  onResetBaselineDefaults,

  targetHeadersMap,
  targetParamsMap,
  targetModifiedMap,
  onUpdateTargetHeader,
  onDeleteTargetHeader,
  onAddTargetHeader,
  onUpdateTargetParam,
  onDeleteTargetParam,
  onAddTargetParam,
  onResetTargetDefaults,
  onEditEndpoint,
}: CollectionConfigStudioProps) {
  const [viewMode, setViewMode] = useState<'SPLIT' | 'BASELINE' | 'TARGET'>('SPLIT');
  const [activeTargetId, setActiveTargetId] = useState<string>(targetIds[0] || '');
  const [isOpen, setIsOpen] = useState(true);

  // Sync active target if targetIds changes
  React.useEffect(() => {
    if (targetIds.length > 0 && (!activeTargetId || !targetIds.includes(activeTargetId))) {
      setActiveTargetId(targetIds[0]);
    }
  }, [targetIds, activeTargetId]);

  const baselineColl = collections.find((c) => c.id === baselineId);
  const activeTargetColl = collections.find((c) => c.id === activeTargetId);

  const currentTargetHeaders = targetHeadersMap[activeTargetId] || [];
  const currentTargetParams = targetParamsMap[activeTargetId] || [];
  const currentTargetModified = !!targetModifiedMap[activeTargetId];

  return (
    <div
      style={{
        background: 'var(--bg-inset)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Studio Header Bar */}
      <div
        style={{
          padding: '14px 20px',
          background: 'var(--bg-inset)',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--accent)',
              cursor: 'pointer',
              padding: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            {isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Sliders size={16} color="var(--accent)" />
              <h2 style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                Collection Headers &amp; Parameters Studio (Both Collections)
              </h2>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: '10px',
                  background: 'rgba(99, 102, 241, 0.2)',
                  color: 'var(--accent)',
                  border: '1px solid rgba(99, 102, 241, 0.3)',
                }}
              >
                Auto-Discovered &amp; Fully Customizable
              </span>
            </div>
            <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '3px 0 0 0' }}>
              Inspect and customize existing headers and query/path parameters for both Baseline &amp; Target collections before running comparison
            </p>
          </div>
        </div>

        {/* View Layout Controls & Target Tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {/* Multi-Target switcher if multiple targets selected */}
          {targetIds.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>Target:</span>
              <div style={{ display: 'flex', gap: '4px' }}>
                {targetIds.map((tid) => {
                  const tColl = collections.find((c) => c.id === tid);
                  const isActive = tid === activeTargetId;
                  return (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => setActiveTargetId(tid)}
                      style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '10px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: isActive ? '1px solid var(--success)' : '1px solid var(--border-color)',
                        background: isActive ? 'rgba(52, 211, 153, 0.2)' : 'var(--bg-inset)',
                        color: isActive ? 'var(--success)' : 'var(--text-muted)',
                      }}
                    >
                      {tColl?.name || 'Target'}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* View Mode Toggle */}
          <div
            style={{
              display: 'flex',
              background: 'var(--code-bg)',
              padding: '2px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
            }}
          >
            <button
              type="button"
              onClick={() => setViewMode('SPLIT')}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                border: 'none',
                background: viewMode === 'SPLIT' ? 'var(--border-color)' : 'transparent',
                color: viewMode === 'SPLIT' ? 'var(--text-main)' : 'var(--text-muted)',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <Columns size={12} /> Side-by-Side Dual View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('BASELINE')}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                border: 'none',
                background: viewMode === 'BASELINE' ? 'rgba(56, 189, 248, 0.2)' : 'transparent',
                color: viewMode === 'BASELINE' ? 'var(--info)' : 'var(--text-muted)',
              }}
            >
              Baseline Only
            </button>
            <button
              type="button"
              onClick={() => setViewMode('TARGET')}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                border: 'none',
                background: viewMode === 'TARGET' ? 'rgba(52, 211, 153, 0.2)' : 'transparent',
                color: viewMode === 'TARGET' ? 'var(--success)' : 'var(--text-muted)',
              }}
            >
              Target Only
            </button>
          </div>
        </div>
      </div>

      {/* Main Studio Panels Body */}
      {isOpen && (
        <div style={{ padding: '16px 20px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                viewMode === 'SPLIT' ? '1fr 1fr' : '1fr',
              gap: '16px',
            }}
          >
            {/* BASELINE PANEL */}
            {(viewMode === 'SPLIT' || viewMode === 'BASELINE') && (
              <CollectionStudioPanel
                role="BASELINE"
                collection={baselineColl}
                headers={baselineHeaders}
                params={baselineParams}
                isModified={baselineModified}
                onUpdateHeader={onUpdateBaselineHeader}
                onDeleteHeader={onDeleteBaselineHeader}
                onAddHeader={onAddBaselineHeader}
                onUpdateParam={onUpdateBaselineParam}
                onDeleteParam={onDeleteBaselineParam}
                onAddParam={onAddBaselineParam}
                onResetDefaults={onResetBaselineDefaults}
                onEditEndpoint={onEditEndpoint}
                quickPresets={[
                  { label: 'Bearer {{token}}', key: 'Authorization', value: 'Bearer {{token}}' },
                  { label: 'Content-Type JSON', key: 'Content-Type', value: 'application/json' },
                  { label: 'X-Request-ID', key: 'X-Request-ID', value: '{{$uuid}}' },
                  { label: 'lang=en', key: 'lang', value: 'en', isParam: true },
                ]}
              />
            )}

            {/* TARGET PANEL */}
            {(viewMode === 'SPLIT' || viewMode === 'TARGET') && (
              <CollectionStudioPanel
                role="TARGET"
                collection={activeTargetColl}
                headers={currentTargetHeaders}
                params={currentTargetParams}
                isModified={currentTargetModified}
                onUpdateHeader={(id, field, val) => onUpdateTargetHeader(activeTargetId, id, field, val)}
                onDeleteHeader={(id) => onDeleteTargetHeader(activeTargetId, id)}
                onAddHeader={() => onAddTargetHeader(activeTargetId)}
                onUpdateParam={(id, field, val) => onUpdateTargetParam(activeTargetId, id, field, val)}
                onDeleteParam={(id) => onDeleteTargetParam(activeTargetId, id)}
                onAddParam={() => onAddTargetParam(activeTargetId)}
                onResetDefaults={() => onResetTargetDefaults(activeTargetId)}
                onEditEndpoint={onEditEndpoint}
                quickPresets={[
                  { label: 'Host {{virtualHost}}', key: 'Host', value: '{{virtualHost}}' },
                  { label: 'X-API-Key', key: 'X-API-Key', value: '{{apiKey}}' },
                  { label: 'Bearer {{token}}', key: 'Authorization', value: 'Bearer {{token}}' },
                  { label: 'Content-Type JSON', key: 'Content-Type', value: 'application/json' },
                ]}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
