'use client';

import React, { useState } from 'react';
import { api } from '@/lib/client-api';
import CodeEditor from '@/components/CodeEditor';
import Tabs from '@/components/Tabs';
import { useToast } from '@/components/ToastProvider';
import { AuthEditor } from '@/components/tester/RequestEditors';

export interface SharedSettingsTarget { kind: 'collection' | 'folder'; id: string; name: string; auth?: any; preScript?: string; postScript?: string }

/** Auth and scripts that a collection or folder passes on to its requests. */
export default function SharedSettingsDialog({ target, onClose, onSaved }: { target: SharedSettingsTarget; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const isFolder = target.kind === 'folder';
  const [tab, setTab] = useState('auth');
  const [auth, setAuth] = useState(target.auth?.type ? target.auth : { type: isFolder ? 'inherit' : 'none' });
  const [preScript, setPreScript] = useState(target.preScript ?? '');
  const [postScript, setPostScript] = useState(target.postScript ?? '');
  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const data = { auth, preScript, postScript };
      await (isFolder ? api('/api/collections/folders', { id: target.id, ...data }, 'PUT') : api(`/api/collections/${target.id}`, data, 'PUT'));
      toast.success('Shared settings saved', target.name);
      onSaved();
    } catch (err: any) {
      toast.error('Could not save the settings', err.message);
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="glass-panel space-y-4" role="dialog" aria-modal="true" aria-label={`Shared settings of ${target.name}`} style={{ width: '100%', maxWidth: 640, padding: 22, maxHeight: '90vh', overflowY: 'auto' }} onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div>
          <h2 style={{ fontSize: 15, fontWeight: 700 }}>Shared by every request in “{target.name}”</h2>
          <p className="hint">Scripts always run, outermost first. Authentication applies to requests set to “From folder or collection”.</p>
        </div>
        <Tabs items={[{ id: 'auth', label: 'Authorization' }, { id: 'pre', label: 'Pre-request', count: preScript.trim() ? '•' : undefined }, { id: 'post', label: 'Test script', count: postScript.trim() ? '•' : undefined }]} active={tab} onChange={setTab} label="Shared settings" />
        {tab === 'auth' && <AuthEditor tab={{ auth }} update={(patch) => patch.auth && setAuth(patch.auth)} inherit={isFolder ? 'Same as the level above' : undefined} />}
        {tab === 'pre' && <CodeEditor value={preScript} onChange={setPreScript} language="javascript" minHeight="220px" />}
        {tab === 'post' && <CodeEditor value={postScript} onChange={setPostScript} language="javascript" minHeight="220px" />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
}
