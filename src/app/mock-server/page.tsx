'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Server,
  Plus,
  Clock,
  ExternalLink,
  Trash2,
  Edit3,
  Copy,
  Check,
  Power,
  Activity,
  X,
  Save,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import CodeEditor from '@/components/CodeEditor';

export default function MockServerPage() {
  const { toast, confirm } = useToast();
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);

  const [mocks, setMocks] = useState<any[]>([]);
  const [recentHits, setRecentHits] = useState<any[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [path, setPath] = useState('/v1/users/:id');
  const [method, setMethod] = useState('GET');
  const [statusCode, setStatusCode] = useState(200);
  const [delayMs, setDelayMs] = useState(0);
  const [enabled, setEnabled] = useState(true);
  const [headerRows, setHeaderRows] = useState<Array<{ key: string; value: string }>>([
    { key: 'Content-Type', value: 'application/json' },
  ]);
  const [responseBody, setResponseBody] = useState(
    '{\n  "id": "{{params.id}}",\n  "requestId": "{{$uuid}}",\n  "status": "active",\n  "timestamp": "{{$isoTimestamp}}"\n}'
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchMocks = useCallback(async () => {
    try {
      const ws = encodeURIComponent(activeWorkspaceId || 'default-workspace-id');
      const res = await fetch(`/api/mock-server?workspaceId=${ws}&includeLogs=true`);
      const data = await res.json();
      if (data && Array.isArray(data.endpoints)) {
        setMocks(data.endpoints);
        setRecentHits(Array.isArray(data.recentHits) ? data.recentHits : []);
      } else if (Array.isArray(data)) {
        setMocks(data);
      }
    } catch {}
  }, [activeWorkspaceId]);

  useEffect(() => {
    fetchMocks();
  }, [fetchMocks]);

  const openCreateModal = () => {
    setEditingId(null);
    setName('Get User Profile Mock');
    setPath('/v1/users/:id');
    setMethod('GET');
    setStatusCode(200);
    setDelayMs(0);
    setEnabled(true);
    setHeaderRows([{ key: 'Content-Type', value: 'application/json' }]);
    setResponseBody(
      '{\n  "id": "{{params.id}}",\n  "requestId": "{{$uuid}}",\n  "status": "active",\n  "timestamp": "{{$isoTimestamp}}"\n}'
    );
    setShowModal(true);
  };

  const openEditModal = (mock: any) => {
    setEditingId(mock.id);
    setName(mock.name || '');
    setPath(mock.path || '/');
    setMethod(mock.method || 'GET');
    setStatusCode(mock.statusCode || 200);
    setDelayMs(mock.delayMs || 0);
    setEnabled(mock.enabled !== false);
    const hdrObj = mock.responseHeaders || { 'Content-Type': 'application/json' };
    setHeaderRows(
      Object.entries(hdrObj).map(([k, v]) => ({ key: k, value: String(v) }))
    );
    setResponseBody(
      typeof mock.responseBody === 'string'
        ? mock.responseBody
        : JSON.stringify(mock.responseBody ?? {}, null, 2)
    );
    setShowModal(true);
  };

  const handleSaveMock = async () => {
    if (!path.trim()) {
      toast.warning('Path Required', 'Provide a route path such as /v1/orders/:id');
      return;
    }

    const responseHeaders: Record<string, string> = {};
    headerRows.forEach((h) => {
      if (h.key.trim()) responseHeaders[h.key.trim()] = h.value;
    });

    try {
      const res = await fetch('/api/mock-server', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId || undefined,
          workspaceId: activeWorkspaceId,
          name: name.trim() || `${method} ${path}`,
          path: path.trim(),
          method,
          statusCode,
          delayMs,
          enabled,
          responseHeaders,
          responseBody,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save mock');
      toast.success(editingId ? 'Mock Updated' : 'Mock Created', `${data.method} /api/mock${data.path}`);
      setShowModal(false);
      fetchMocks();
    } catch (err: any) {
      toast.error('Save Error', err.message);
    }
  };

  const handleToggleEnabled = async (mock: any) => {
    try {
      await fetch('/api/mock-server', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: mock.id, enabled: !mock.enabled }),
      });
      fetchMocks();
    } catch {}
  };

  const handleDeleteMock = async (mock: any) => {
    const ok = await confirm({
      title: 'Delete Mock Route?',
      message: `Delete mock route "${mock.method} /api/mock${mock.path}"?`,
      confirmLabel: 'Delete Mock',
      danger: true,
    });
    if (!ok) return;
    try {
      await fetch(`/api/mock-server?id=${encodeURIComponent(mock.id)}`, { method: 'DELETE' });
      toast.success('Mock Deleted');
      fetchMocks();
    } catch (err: any) {
      toast.error('Delete Failed', err.message);
    }
  };

  const copyMockCurl = (mock: any) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    const samplePath = String(mock.path).replace(/:([a-zA-Z0-9_]+)/g, '101').replace(/\{([a-zA-Z0-9_]+)\}/g, '101');
    const curl = `curl --location --request ${mock.method} '${origin}/api/mock${samplePath}'`;
    navigator.clipboard.writeText(curl);
    setCopiedId(mock.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Server size={22} color="var(--purple)" /> Dynamic Mock Server Engine
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Simulate REST routes with dynamic path params (<code>/users/:id</code>), template interpolation (<code>{'{{params.id}}'}</code>, <code>{'{{$uuid}}'}</code>), custom headers, and latency
          </p>
        </div>

        <button type="button" onClick={openCreateModal} className="btn btn-primary">
          <Plus size={15} /> New Mock Endpoint
        </button>
      </div>

      {/* Mock Endpoints Grid */}
      {mocks.length === 0 ? (
        <div className="glass-card" style={{ padding: '44px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <p style={{ fontSize: '15px', fontWeight: 700 }}>No Mock Endpoints Configured</p>
          <p style={{ fontSize: '12.5px', marginTop: '4px', marginBottom: '14px' }}>
            Create instant mock endpoints served live at <code>/api/mock/...</code> for local development and parity testing.
          </p>
          <button onClick={openCreateModal} className="btn btn-primary btn-sm">
            <Plus size={14} /> Create Mock Endpoint
          </button>
        </div>
      ) : (
        <div className="grid-cols-3">
          {mocks.map((mock) => {
            const samplePath = String(mock.path)
              .replace(/:([a-zA-Z0-9_]+)/g, '101')
              .replace(/\{([a-zA-Z0-9_]+)\}/g, '101');
            return (
              <div
                key={mock.id}
                className="glass-card flex-col justify-between"
                style={{ opacity: mock.enabled ? 1 : 0.6, gap: '10px' }}
              >
                <div>
                  <div className="flex items-center justify-between" style={{ marginBottom: '8px' }}>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <span className={`badge badge-${(mock.method || 'GET').toLowerCase()}`}>
                        {mock.method}
                      </span>
                      <span className="badge badge-passed">HTTP {mock.statusCode}</span>
                    </div>

                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => handleToggleEnabled(mock)}
                        className="btn btn-secondary btn-sm"
                        style={{ padding: '4px 7px' }}
                        title={mock.enabled ? 'Disable Mock' : 'Enable Mock'}
                      >
                        <Power size={12} color={mock.enabled ? 'var(--success)' : 'var(--text-dim)'} />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(mock)}
                        className="btn btn-secondary btn-sm"
                        style={{ padding: '4px 7px' }}
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMock(mock)}
                        className="btn btn-danger btn-sm"
                        style={{ padding: '4px 7px' }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  <h2 style={{ fontSize: '15px', fontWeight: 800, marginBottom: '6px' }}>{mock.name}</h2>

                  <a
                    href={`/api/mock${samplePath}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono"
                    style={{
                      fontSize: '11.5px',
                      color: 'var(--info)',
                      background: 'var(--code-bg)',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      textDecoration: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>/api/mock{mock.path}</span>
                    <ExternalLink size={12} />
                  </a>
                </div>

                <div
                  style={{
                    paddingTop: '10px',
                    borderTop: '1px solid var(--border-color)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '11.5px',
                  }}
                >
                  <span className="font-mono" style={{ color: 'var(--warning)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <Clock size={12} /> {mock.delayMs}ms
                  </span>
                  <button
                    type="button"
                    onClick={() => copyMockCurl(mock)}
                    className="btn btn-secondary btn-sm"
                    style={{ padding: '3px 8px', fontSize: '11px' }}
                  >
                    {copiedId === mock.id ? <Check size={11} color="var(--success)" /> : <Copy size={11} />}
                    {copiedId === mock.id ? 'Copied cURL' : 'Copy cURL'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recent Mock Hits Telemetry */}
      {recentHits.length > 0 && (
        <div className="glass-card">
          <h3 style={{ fontSize: '14px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
            <Activity size={16} color="var(--success)" /> Recent Incoming Mock Hits ({recentHits.length})
          </h3>
          <div className="table-wrapper">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Matched Route</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {recentHits.slice(0, 10).map((hit) => (
                  <tr key={hit.id}>
                    <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {new Date(hit.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="font-mono" style={{ fontWeight: 700, color: 'var(--info)' }}>
                      {hit.target}
                    </td>
                    <td className="font-mono" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                      {hit.details ? JSON.stringify(hit.details) : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Mock Modal */}
      {showModal && (
        <div className="modal-overlay">
          <div
            className="glass-panel"
            style={{ width: '100%', maxWidth: '660px', maxHeight: '90vh', padding: '24px', overflowY: 'auto' }}
          >
            <div className="flex items-center justify-between" style={{ marginBottom: '14px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 800 }}>
                {editingId ? 'Edit Mock Endpoint' : 'Create Mock Endpoint'}
              </h2>
              <button onClick={() => setShowModal(false)} className="btn btn-secondary btn-sm">
                <X size={14} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Endpoint Name
                </label>
                <input
                  className="form-input"
                  style={{ marginTop: '4px' }}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 2.2fr 0.9fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>Method</label>
                  <select
                    className="form-select"
                    style={{ width: '100%', marginTop: '4px' }}
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                  >
                    {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
                    Route Path (supports :param)
                  </label>
                  <input
                    className="form-input font-mono"
                    style={{ marginTop: '4px' }}
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                    placeholder="/v1/users/:id"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>HTTP Status</label>
                  <input
                    type="number"
                    className="form-input font-mono"
                    style={{ marginTop: '4px' }}
                    value={statusCode}
                    onChange={(e) => setStatusCode(Number(e.target.value) || 200)}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>Delay (ms)</label>
                  <input
                    type="number"
                    min={0}
                    className="form-input font-mono"
                    style={{ marginTop: '4px' }}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              {/* Custom Response Headers */}
              <div>
                <div className="flex items-center justify-between" style={{ marginBottom: '6px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                    Response Headers
                  </label>
                  <button
                    type="button"
                    onClick={() => setHeaderRows([...headerRows, { key: '', value: '' }])}
                    className="btn btn-secondary btn-sm"
                  >
                    <Plus size={12} /> Add Header
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {headerRows.map((hr, idx) => (
                    <div key={idx} style={{ display: 'flex', gap: '6px' }}>
                      <input
                        className="form-input font-mono"
                        placeholder="Header key"
                        value={hr.key}
                        onChange={(e) => {
                          const copy = [...headerRows];
                          copy[idx].key = e.target.value;
                          setHeaderRows(copy);
                        }}
                      />
                      <input
                        className="form-input font-mono"
                        placeholder="Header value"
                        value={hr.value}
                        onChange={(e) => {
                          const copy = [...headerRows];
                          copy[idx].value = e.target.value;
                          setHeaderRows(copy);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setHeaderRows(headerRows.filter((_, i) => i !== idx))}
                        className="btn btn-danger btn-sm"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Response Payload Editor */}
              <div>
                <CodeEditor
                  value={responseBody}
                  onChange={setResponseBody}
                  language="json"
                  label="RESPONSE BODY (SUPPORTS {{params.*}}, {{query.*}}, {{$uuid}}, {{$isoTimestamp}})"
                  minHeight="180px"
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button onClick={() => setShowModal(false)} className="btn btn-secondary">
                  Cancel
                </button>
                <button onClick={handleSaveMock} className="btn btn-primary">
                  <Save size={14} /> Save Mock Endpoint
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
