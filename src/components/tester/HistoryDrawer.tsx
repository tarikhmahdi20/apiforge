'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '@/lib/client-api';
import { useToast } from '@/components/ToastProvider';

export default function HistoryDrawer({ workspaceId, onClose, onOpen }: { workspaceId: string; onClose: () => void; onOpen: (request: any) => void }) {
  const { toast, confirm } = useToast();
  const [items, setItems] = useState<any[] | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    api(`/api/request-history?workspaceId=${encodeURIComponent(workspaceId)}&q=${encodeURIComponent(q)}`).then(setItems).catch((err) => {
      setItems([]);
      toast.error('Could not load history', err.message);
    });
  }, [workspaceId, q, toast]);
  useEffect(() => {
    const timer = setTimeout(load, 200);
    return () => clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  const clear = async () => {
    if (!(await confirm({ title: 'Clear request history?', message: 'All history in this workspace is deleted. Saved requests are not affected.', confirmLabel: 'Clear history', danger: true }))) return;
    try {
      await api(`/api/request-history?workspaceId=${encodeURIComponent(workspaceId)}`, undefined, 'DELETE');
      load();
    } catch (err: any) {
      toast.error('Could not clear history', err.message);
    }
  };
  return (
    <aside className="drawer" role="dialog" aria-label="Request history">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 14 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, flex: 1 }}>History</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={clear} disabled={!items?.length}>Clear</button>
        <button type="button" className="icon-btn" aria-label="Close history" onClick={onClose}><X size={16} /></button>
      </div>
      <div style={{ padding: '0 14px 10px' }}><input autoFocus type="search" className="form-input" placeholder="Filter by URL" aria-label="Filter history by URL" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div style={{ overflowY: 'auto', flex: 1 }}>
        {items?.length === 0 && <p className="hint" style={{ padding: 14 }}>{q ? 'No requests match.' : 'Requests you send appear here.'}</p>}
        {items?.map((h) => (
          <button key={h.id} type="button" className="list-btn" onClick={() => onOpen({ ...h.request, name: h.name, method: h.method })}>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}>
              <span className={`badge badge-${h.method.toLowerCase()}`}>{h.method}</span>
              <strong style={{ color: h.error || h.statusCode >= 400 ? 'var(--danger)' : 'var(--success)' }}>{h.statusCode || 'Failed'}</strong>
              <span className="hint">{h.responseTime} ms</span>
              <span className="hint" style={{ marginLeft: 'auto' }}>{new Date(h.createdAt).toLocaleString()}</span>
            </span>
            <span className="font-mono" style={{ fontSize: 11.5, display: 'block', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.url}</span>
          </button>
        ))}
      </div>
      <p className="hint" style={{ padding: 12 }}>Credentials are masked in history, so add them again after opening an entry.</p>
    </aside>
  );
}
