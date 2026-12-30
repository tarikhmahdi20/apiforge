'use client';

import React, { useState, useMemo } from 'react';
import {
  Braces,
  Maximize2,
  Minimize2,
  Copy,
  Check,
  Download,
  Trash2,
  ArrowLeftRight,
  GitCompare,
  AlertCircle,
  CheckCircle2,
  Sliders,
  Filter,
  Search,
} from 'lucide-react';
import { JSONPath } from 'jsonpath-plus';
import CodeEditor from '@/components/CodeEditor';
import JsonDiffViewer from '@/components/JsonDiffViewer';
import { compareObjects, DiffItem } from '@/lib/diff-engine';
import { downloadFile } from '@/lib/report-downloader';
import { useToast } from '@/components/ToastProvider';

const SAMPLE_SINGLE_JSON = JSON.stringify(
  {
    orderId: 'ORD-98214',
    customerId: 'cus_49102',
    service: 'checkout-gateway',
    status: 'COMPLETED',
    details: {
      subtotal: 149.5,
      currency: 'USD',
      autoRenew: true,
      processedAt: '2026-10-05T08:30:00Z',
      items: [
        { sku: 'PRO-PLAN-ANNUAL', quantity: 1, unitPrice: 120.0 },
        { sku: 'ADDON-ANALYTICS', quantity: 1, unitPrice: 29.5 },
      ],
    },
    metadata: {
      region: 'us-east-1',
      gateway: 'orders-service-v2',
      version: '2.4.0',
    },
  },
  null,
  2
);

const SAMPLE_BASELINE_JSON = JSON.stringify(
  {
    service: 'orders-api',
    endpoint: '/v1/orders/ORD-98214',
    status: 'SUCCESS',
    latencyBudgetMs: 120,
    data: {
      orderId: 'ORD-98214',
      isActive: true,
      tier: 'STANDARD',
      totalAmount: 145.2,
      lastUpdated: '2026-10-04T12:00:00Z',
    },
  },
  null,
  2
);

const SAMPLE_TARGET_JSON = JSON.stringify(
  {
    service: 'orders-api',
    endpoint: '/v1/orders/ORD-98214',
    status: 'SUCCESS',
    latencyBudgetMs: 95,
    data: {
      orderId: 'ORD-98214',
      isActive: true,
      tier: 'ENTERPRISE',
      totalAmount: 145.2,
      lastUpdated: '2026-10-05T08:00:00Z',
      v2Metadata: {
        migrated: true,
        workerNode: 'worker-04',
      },
    },
  },
  null,
  2
);

export default function JsonBeautifierPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'beautifier' | 'compare'>('beautifier');

  // ==========================================
  // BEAUTIFIER & JSONPATH STATE
  // ==========================================
  const [singleJson, setSingleJson] = useState<string>(SAMPLE_SINGLE_JSON);
  const [indentSize, setIndentSize] = useState<string>('2');
  const [beautifyError, setBeautifyError] = useState<string | null>(null);
  const [copiedSingle, setCopiedSingle] = useState(false);
  const [jsonPathQuery, setJsonPathQuery] = useState<string>('$.details.items[*].sku');

  // ==========================================
  // COMPARATOR STATE
  // ==========================================
  const [baselineJson, setBaselineJson] = useState<string>(SAMPLE_BASELINE_JSON);
  const [targetJson, setTargetJson] = useState<string>(SAMPLE_TARGET_JSON);
  const [comparisonMode, setComparisonMode] = useState<'EXACT' | 'STRUCTURAL' | 'SCHEMA'>('EXACT');
  const [ignoredFields, setIgnoredFields] = useState<string[]>([
    'timestamp',
    'lastUpdated',
    'requestId',
    'traceId',
    'createdAt',
  ]);
  const [newIgnoreField, setNewIgnoreField] = useState('');

  // ==========================================
  // BEAUTIFIER HANDLERS
  // ==========================================
  const handleBeautify = (spaces = indentSize) => {
    try {
      const parsed = JSON.parse(singleJson);
      const spaceVal = spaces === 'tab' ? '\t' : Number(spaces);
      setSingleJson(JSON.stringify(parsed, null, spaceVal));
      setBeautifyError(null);
    } catch (err: any) {
      setBeautifyError(err.message);
    }
  };

  const handleMinify = () => {
    try {
      const parsed = JSON.parse(singleJson);
      setSingleJson(JSON.stringify(parsed));
      setBeautifyError(null);
    } catch (err: any) {
      setBeautifyError(err.message);
    }
  };

  const handleSortKeys = () => {
    try {
      const sortObj = (obj: any): any => {
        if (Array.isArray(obj)) return obj.map(sortObj);
        if (obj !== null && typeof obj === 'object') {
          return Object.keys(obj)
            .sort()
            .reduce((result: any, key: string) => {
              result[key] = sortObj(obj[key]);
              return result;
            }, {});
        }
        return obj;
      };

      const parsed = JSON.parse(singleJson);
      const sorted = sortObj(parsed);
      const spaceVal = indentSize === 'tab' ? '\t' : Number(indentSize) || 2;
      setSingleJson(JSON.stringify(sorted, null, spaceVal));
      setBeautifyError(null);
      toast.success('Sorted JSON keys alphabetically');
    } catch (err: any) {
      setBeautifyError(err.message);
    }
  };

  const handleUnescape = () => {
    try {
      const raw = singleJson.trim();
      let unescaped = raw;
      if (raw.startsWith('"') && raw.endsWith('"')) {
        unescaped = JSON.parse(raw);
      } else if (raw.includes('\\"')) {
        unescaped = raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
      const parsed = JSON.parse(unescaped);
      setSingleJson(JSON.stringify(parsed, null, 2));
      setBeautifyError(null);
    } catch (err: any) {
      setBeautifyError('Could not unescape: ' + err.message);
    }
  };

  const handleEscape = () => {
    try {
      const parsed = JSON.parse(singleJson);
      const minified = JSON.stringify(parsed);
      setSingleJson(JSON.stringify(minified));
      setBeautifyError(null);
    } catch (err: any) {
      setBeautifyError(err.message);
    }
  };

  const handleDownload = () => {
    downloadFile(`formatted_${Date.now()}.json`, singleJson, 'application/json');
    toast.success('Exported .json file');
  };

  const handleCopySingle = () => {
    navigator.clipboard.writeText(singleJson);
    setCopiedSingle(true);
    setTimeout(() => setCopiedSingle(false), 1800);
  };

  // JSON Stats & JSONPath evaluation
  const parsedSingle = useMemo(() => {
    try {
      const obj = JSON.parse(singleJson);
      setBeautifyError(null);
      return obj;
    } catch (err: any) {
      setBeautifyError(err.message);
      return null;
    }
  }, [singleJson]);

  const parsedMeta = useMemo(() => {
    if (!parsedSingle || typeof parsedSingle !== 'object') {
      return { keys: 0, depth: 0, size: singleJson.length };
    }
    const getStats = (o: any, d = 1): { keys: number; depth: number } => {
      if (typeof o !== 'object' || o === null) return { keys: 0, depth: d };
      let kCount = Object.keys(o).length;
      let maxD = d;
      for (const k in o) {
        const sub = getStats(o[k], d + 1);
        kCount += sub.keys;
        if (sub.depth > maxD) maxD = sub.depth;
      }
      return { keys: kCount, depth: maxD };
    };
    return { ...getStats(parsedSingle), size: singleJson.length };
  }, [parsedSingle, singleJson.length]);

  const jsonPathResult = useMemo(() => {
    if (!parsedSingle || !jsonPathQuery.trim()) return null;
    try {
      const normalizedQuery = jsonPathQuery.trim().startsWith('$')
        ? jsonPathQuery.trim()
        : `$.${jsonPathQuery.trim()}`;
      const matches = JSONPath({ path: normalizedQuery, json: parsedSingle });
      return { ok: true, value: matches };
    } catch (err: any) {
      return { ok: false, error: err.message || 'Invalid JSONPath query' };
    }
  }, [parsedSingle, jsonPathQuery]);

  // ==========================================
  // COMPARATOR COMPUTATION
  // ==========================================
  const compareAnalysis = useMemo(() => {
    try {
      const baseObj = JSON.parse(baselineJson);
      const targetObj = JSON.parse(targetJson);
      const diffs: DiffItem[] = compareObjects(baseObj, targetObj, {
        mode: comparisonMode,
        ignoredFields,
      });
      return { baseObj, targetObj, diffs, error: null as string | null };
    } catch (err: any) {
      return {
        baseObj: baselineJson,
        targetObj: targetJson,
        diffs: [] as DiffItem[],
        error: 'Invalid JSON in Baseline or Target payload: ' + err.message,
      };
    }
  }, [baselineJson, targetJson, comparisonMode, ignoredFields]);

  const handleSwap = () => {
    const temp = baselineJson;
    setBaselineJson(targetJson);
    setTargetJson(temp);
  };

  const addIgnoredField = () => {
    const trimmed = newIgnoreField.trim();
    if (trimmed && !ignoredFields.includes(trimmed)) {
      setIgnoredFields([...ignoredFields, trimmed]);
      setNewIgnoreField('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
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
            <Braces size={24} color="var(--accent)" /> JSON Studio, JSONPath &amp; Diff Inspector
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Format, minify, sort keys, evaluate live JSONPath queries, and inspect side-by-side structural &amp; line-level JSON diffs
          </p>
        </div>

        <div
          style={{
            display: 'flex',
            gap: '4px',
            background: 'var(--bg-inset)',
            padding: '4px',
            borderRadius: '10px',
            border: '1px solid var(--border-color)',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('beautifier')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: activeTab === 'beautifier' ? 'var(--primary)' : 'transparent',
              color: activeTab === 'beautifier' ? 'white' : 'var(--text-muted)',
            }}
          >
            <Maximize2 size={13} /> Beautifier &amp; JSONPath
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('compare')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: activeTab === 'compare' ? 'var(--primary)' : 'transparent',
              color: activeTab === 'compare' ? 'white' : 'var(--text-muted)',
            }}
          >
            <GitCompare size={13} /> Side-by-Side Diff
          </button>
        </div>
      </div>

      {/* ========================================================= */}
      {/* TAB 1: JSON BEAUTIFIER & JSONPATH EVALUATOR */}
      {/* ========================================================= */}
      {activeTab === 'beautifier' && (
        <div className="space-y-4">
          {/* Action Toolbar */}
          <div
            className="glass-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '12px 16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginRight: '6px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>Indent:</span>
                <select
                  value={indentSize}
                  onChange={(e) => {
                    setIndentSize(e.target.value);
                    handleBeautify(e.target.value);
                  }}
                  className="form-input"
                  style={{ width: '96px', height: '30px', fontSize: '11px', padding: '0 8px' }}
                >
                  <option value="2">2 Spaces</option>
                  <option value="4">4 Spaces</option>
                  <option value="tab">1 Tab</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => handleBeautify()}
                className="btn btn-primary btn-sm"
                style={{ fontSize: '11px' }}
              >
                <Maximize2 size={12} /> Beautify
              </button>
              <button
                type="button"
                onClick={handleMinify}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                <Minimize2 size={12} /> Minify
              </button>
              <button
                type="button"
                onClick={handleSortKeys}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                <Sliders size={12} /> Sort Keys
              </button>
              <button
                type="button"
                onClick={handleUnescape}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                Unescape
              </button>
              <button
                type="button"
                onClick={handleEscape}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                Escape String
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                onClick={handleCopySingle}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                {copiedSingle ? <Check size={12} color="var(--success)" /> : <Copy size={12} />}
                {copiedSingle ? 'Copied!' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                <Download size={12} /> Export .json
              </button>
              <button
                type="button"
                onClick={() => setSingleJson('')}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px', color: 'var(--danger)' }}
              >
                <Trash2 size={12} /> Clear
              </button>
            </div>
          </div>

          {/* Metrics & Validation Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 4px',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div>
              {beautifyError ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    color: 'var(--danger)',
                    fontSize: '12px',
                  }}
                >
                  <AlertCircle size={14} /> <span>Syntax Error: {beautifyError}</span>
                </div>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    color: 'var(--success)',
                    fontSize: '12px',
                  }}
                >
                  <CheckCircle2 size={14} /> <span>Valid JSON Document</span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '14px', fontSize: '11.5px', color: 'var(--text-muted)' }}>
              <span>
                Total Keys: <strong style={{ color: 'var(--text-main)' }}>{parsedMeta.keys}</strong>
              </span>
              <span>
                Max Depth: <strong style={{ color: 'var(--text-main)' }}>{parsedMeta.depth}</strong>
              </span>
              <span>
                Payload Size:{' '}
                <strong style={{ color: 'var(--text-main)' }}>{(parsedMeta.size / 1024).toFixed(2)} KB</strong> (
                {parsedMeta.size} B)
              </span>
            </div>
          </div>

          {/* Main Editor + Live JSONPath Split */}
          <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: '16px' }}>
            <div className="glass-card" style={{ padding: '14px' }}>
              <CodeEditor
                label="JSON Document"
                language="json"
                value={singleJson}
                onChange={setSingleJson}
                minHeight="400px"
                maxHeight="560px"
              />
            </div>

            <div className="glass-card flex-col" style={{ padding: '16px', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Search size={15} color="var(--accent)" />
                <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-main)' }}>
                  Live JSONPath Evaluator
                </span>
              </div>
              <input
                type="text"
                value={jsonPathQuery}
                onChange={(e) => setJsonPathQuery(e.target.value)}
                placeholder="e.g. $.details.items[*].sku or $.orderId"
                className="form-input font-mono"
                style={{ fontSize: '12px', color: 'var(--info)' }}
              />
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {['$.orderId', '$.details.items[*].sku', '$.details.subtotal', '$.metadata.region'].map(
                  (expr) => (
                    <button
                      key={expr}
                      type="button"
                      onClick={() => setJsonPathQuery(expr)}
                      style={{
                        fontSize: '10.5px',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--code-bg)',
                        color: 'var(--accent)',
                        cursor: 'pointer',
                        fontFamily: 'monospace',
                      }}
                    >
                      {expr}
                    </button>
                  )
                )}
              </div>

              <CodeEditor
                label="Matched Result"
                language="json"
                readOnly
                minHeight="280px"
                value={
                  !jsonPathResult
                    ? '// Enter a JSONPath expression above'
                    : jsonPathResult.ok
                    ? JSON.stringify(jsonPathResult.value, null, 2)
                    : `// ${jsonPathResult.error}`
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 2: SIDE-BY-SIDE JSON COMPARATOR */}
      {/* ========================================================= */}
      {activeTab === 'compare' && (
        <div className="space-y-4">
          <div
            className="glass-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '12px 16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)' }}>
                Comparison Rules:
              </span>
              {(['EXACT', 'STRUCTURAL', 'SCHEMA'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setComparisonMode(m)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: comparisonMode === m ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                    background:
                      comparisonMode === m ? 'rgba(99, 102, 241, 0.2)' : 'transparent',
                    color: comparisonMode === m ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  {m === 'EXACT'
                    ? 'EXACT (Values & Types)'
                    : m === 'STRUCTURAL'
                    ? 'STRUCTURAL (Keys Only)'
                    : 'SCHEMA (Keys & Types)'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleSwap}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '11px' }}
            >
              <ArrowLeftRight size={13} /> Swap Baseline &amp; Target
            </button>
          </div>

          {/* Ignored Fields Bar */}
          <div
            className="glass-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 16px',
              flexWrap: 'wrap',
            }}
          >
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                color: 'var(--text-muted)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <Filter size={13} /> Ignored Dynamic Fields:
            </span>
            {ignoredFields.map((field) => (
              <span
                key={field}
                style={{
                  fontSize: '11px',
                  background: 'var(--border-color)',
                  color: 'var(--text-secondary)',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                {field}
                <button
                  type="button"
                  onClick={() => setIgnoredFields(ignoredFields.filter((f) => f !== field))}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  ✕
                </button>
              </span>
            ))}
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
              <input
                type="text"
                value={newIgnoreField}
                onChange={(e) => setNewIgnoreField(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addIgnoredField()}
                placeholder="Add field..."
                className="form-input"
                style={{ height: '26px', fontSize: '11px', width: '130px' }}
              />
              <button
                type="button"
                onClick={addIgnoredField}
                className="btn btn-secondary btn-sm"
                style={{ height: '26px', padding: '0 8px', fontSize: '11px' }}
              >
                Add
              </button>
            </div>
          </div>

          {/* Input Editors */}
          <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="glass-card" style={{ padding: '14px' }}>
              <CodeEditor
                label="Baseline JSON"
                language="json"
                value={baselineJson}
                onChange={setBaselineJson}
                minHeight="240px"
              />
            </div>
            <div className="glass-card" style={{ padding: '14px' }}>
              <CodeEditor
                label="Target JSON"
                language="json"
                value={targetJson}
                onChange={setTargetJson}
                minHeight="240px"
              />
            </div>
          </div>

          {/* Visual Line-by-Line Diff Viewer */}
          <JsonDiffViewer
            baseline={compareAnalysis.baseObj}
            target={compareAnalysis.targetObj}
            baselineTitle="Baseline JSON"
            targetTitle="Target JSON"
          />

          {/* Structural Field-Level Diffs */}
          <div className="glass-card" style={{ padding: '18px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: '1px solid var(--border-color)',
                paddingBottom: '12px',
                marginBottom: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <GitCompare size={17} color="var(--accent)" />
                <h3 style={{ fontSize: '14.5px', fontWeight: 800, color: 'var(--text-main)' }}>
                  Rule-Based Field Differences ({compareAnalysis.diffs.length})
                </h3>
              </div>
              <span
                className={`badge ${
                  compareAnalysis.diffs.length === 0 && !compareAnalysis.error
                    ? 'badge-passed'
                    : 'badge-failed'
                }`}
              >
                {compareAnalysis.error
                  ? 'INVALID JSON'
                  : compareAnalysis.diffs.length === 0
                  ? 'PARITY MATCH'
                  : `${compareAnalysis.diffs.length} MISMATCHES`}
              </span>
            </div>

            {compareAnalysis.error && (
              <div style={{ color: 'var(--danger)', fontSize: '12px' }}>{compareAnalysis.error}</div>
            )}

            {!compareAnalysis.error && compareAnalysis.diffs.length === 0 && (
              <div
                style={{
                  padding: '18px',
                  textAlign: 'center',
                  color: 'var(--success)',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                }}
              >
                <CheckCircle2 size={18} /> Payloads satisfy {comparisonMode} parity rules (ignoring{' '}
                {ignoredFields.length} dynamic fields).
              </div>
            )}

            {compareAnalysis.diffs.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {compareAnalysis.diffs.map((d, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: 'var(--code-bg)',
                      border: '1px solid var(--border-color)',
                      display: 'grid',
                      gridTemplateColumns: '1.2fr 1fr 1fr 110px',
                      alignItems: 'center',
                      gap: '12px',
                      fontSize: '12px',
                    }}
                  >
                    <div>
                      <div className="font-mono" style={{ color: 'var(--info)', fontWeight: 700 }}>
                        {d.path || '$'}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        {d.message}
                      </div>
                    </div>

                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <span style={{ fontSize: '10px', color: 'var(--text-dim)', display: 'block' }}>
                        Baseline:
                      </span>
                      <span className="font-mono" style={{ color: 'var(--danger)', fontSize: '11px' }}>
                        {d.baselineValue === undefined ? '—' : JSON.stringify(d.baselineValue)}
                      </span>
                    </div>

                    <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <span style={{ fontSize: '10px', color: 'var(--text-dim)', display: 'block' }}>
                        Target:
                      </span>
                      <span className="font-mono" style={{ color: 'var(--success)', fontSize: '11px' }}>
                        {d.targetValue === undefined ? '—' : JSON.stringify(d.targetValue)}
                      </span>
                    </div>

                    <div style={{ textAlign: 'right' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: '4px',
                          background:
                            d.severity === 'CRITICAL'
                              ? 'rgba(239, 68, 68, 0.2)'
                              : 'rgba(245, 158, 11, 0.2)',
                          color: d.severity === 'CRITICAL' ? 'var(--danger)' : 'var(--warning)',
                        }}
                      >
                        {d.type}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
