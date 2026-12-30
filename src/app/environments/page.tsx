'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Globe,
  Plus,
  Eye,
  EyeOff,
  Shield,
  Trash2,
  Check,
  Save,
  Upload,
  Download,
  Copy,
  Star,
  Search,
  Sparkles,
  CheckCircle2,
  Edit3,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';
import { downloadFile } from '@/lib/report-downloader';

interface VariableItem {
  id?: string;
  key: string;
  value: string;
  isSecret: boolean;
  enabled: boolean;
}

const DEFAULT_STARTER_VARS: VariableItem[] = [
  { key: 'baseUrl', value: 'http://localhost:3000/api/mock', isSecret: false, enabled: true },
  { key: 'apiVersion', value: 'v1', isSecret: false, enabled: true },
  { key: 'token', value: 'demo_bearer_token_2026', isSecret: true, enabled: true },
];

export default function EnvironmentsPage() {
  const {
    activeWorkspaceId,
    environments,
    activeEnvironmentId,
    setActiveEnvironmentId,
    fetchEnvironments,
  } = useAppStore();
  const { toast, confirm } = useToast();

  const [selectedEnvId, setSelectedEnvId] = useState<string>('');
  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [revealAllSecrets, setRevealAllSecrets] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  // Active Environment editing state
  const [editableName, setEditableName] = useState('');
  const [editableIsProd, setEditableIsProd] = useState(false);
  const [editableIsDefault, setEditableIsDefault] = useState(false);
  const [editableVariables, setEditableVariables] = useState<VariableItem[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Create Environment Modal state
  const [envName, setEnvName] = useState('');
  const [isProd, setIsProd] = useState(false);
  const [isDefaultNew, setIsDefaultNew] = useState(false);
  const [newEnvVars, setNewEnvVars] = useState<VariableItem[]>(DEFAULT_STARTER_VARS);

  // Bulk import state
  const [bulkText, setBulkText] = useState('');

  useEffect(() => {
    fetchEnvironments(activeWorkspaceId);
  }, [activeWorkspaceId, fetchEnvironments]);

  useEffect(() => {
    if (environments.length > 0) {
      if (!selectedEnvId || !environments.some((e) => e.id === selectedEnvId)) {
        setSelectedEnvId(activeEnvironmentId || environments[0].id);
      }
    } else {
      setSelectedEnvId('');
    }
  }, [environments, activeEnvironmentId, selectedEnvId]);

  const selectedEnv = useMemo(
    () => environments.find((e) => e.id === selectedEnvId) || null,
    [environments, selectedEnvId]
  );

  // Sync editor state whenever selected environment changes
  useEffect(() => {
    if (selectedEnv) {
      setEditableName(selectedEnv.name);
      setEditableIsProd(!!selectedEnv.isProduction);
      setEditableIsDefault(!!selectedEnv.isDefault);
      setEditableVariables(
        (selectedEnv.variables || []).map((v) => ({
          id: v.id,
          key: v.key,
          value: v.value,
          isSecret: !!v.isSecret,
          enabled: v.enabled !== false,
        }))
      );
      setIsDirty(false);
      setRevealAllSecrets(false);
      setShowSecret({});
    }
  }, [selectedEnv]);

  const filteredVariables = useMemo(() => {
    if (!searchQuery.trim()) {
      return editableVariables.map((v, index) => ({ item: v, index }));
    }
    const q = searchQuery.toLowerCase();
    return editableVariables
      .map((v, index) => ({ item: v, index }))
      .filter(
        ({ item }) =>
          item.key.toLowerCase().includes(q) ||
          (!item.isSecret && item.value.toLowerCase().includes(q))
      );
  }, [editableVariables, searchQuery]);

  const handleAddVariable = () => {
    setEditableVariables((prev) => [
      ...prev,
      {
        id: `temp_${Date.now()}`,
        key: '',
        value: '',
        isSecret: false,
        enabled: true,
      },
    ]);
    setIsDirty(true);
  };

  const handleUpdateVariable = (index: number, field: keyof VariableItem, value: any) => {
    setEditableVariables((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
    setIsDirty(true);
  };

  const handleDeleteVariable = (index: number) => {
    setEditableVariables((prev) => prev.filter((_, idx) => idx !== index));
    setIsDirty(true);
  };

  const handleSaveEnvironment = async () => {
    if (!selectedEnv) return;
    if (!editableName.trim()) {
      toast.error('Environment name cannot be empty');
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch('/api/environments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedEnv.id,
          name: editableName.trim(),
          isProduction: editableIsProd,
          isDefault: editableIsDefault,
          variables: editableVariables,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save environment');

      await fetchEnvironments(activeWorkspaceId);
      setIsDirty(false);
      toast.success('Environment saved', `Updated "${data.name}" (${data.variables?.length || 0} variables)`);
    } catch (err: any) {
      toast.error('Save failed', err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateEnv = async () => {
    if (!envName.trim()) {
      toast.error('Please enter an environment name');
      return;
    }
    try {
      const validVars = newEnvVars.filter((v) => v.key && v.key.trim() !== '');
      const res = await fetch('/api/environments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: activeWorkspaceId,
          name: envName.trim(),
          isProduction: isProd,
          isDefault: isDefaultNew,
          variables: validVars,
        }),
      });
      const created = await res.json();
      if (!res.ok) throw new Error(created.error || 'Failed to create environment');

      setEnvName('');
      setIsProd(false);
      setIsDefaultNew(false);
      setNewEnvVars(DEFAULT_STARTER_VARS);
      setShowCreateModal(false);
      await fetchEnvironments(activeWorkspaceId);
      setSelectedEnvId(created.id);
      setActiveEnvironmentId(created.id);
      toast.success('Environment created & activated', created.name);
    } catch (err: any) {
      toast.error('Failed to create environment', err.message);
    }
  };

  const handleDuplicateEnvironment = async () => {
    if (!selectedEnv) return;
    try {
      const res = await fetch('/api/environments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: activeWorkspaceId,
          name: `${editableName || selectedEnv.name} (Copy)`,
          isProduction: false,
          isDefault: false,
          variables: editableVariables,
        }),
      });
      const created = await res.json();
      if (!res.ok) throw new Error(created.error || 'Failed to duplicate');
      await fetchEnvironments(activeWorkspaceId);
      setSelectedEnvId(created.id);
      toast.success('Environment duplicated', created.name);
    } catch (err: any) {
      toast.error('Duplicate failed', err.message);
    }
  };

  const handleDeleteEnvironment = async (id: string, name: string) => {
    const ok = await confirm({
      title: 'Delete Environment',
      message: `Are you sure you want to permanently delete "${name}" and all its variables?`,
      confirmLabel: 'Delete Environment',
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/environments?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to delete environment');
      await fetchEnvironments(activeWorkspaceId);
      toast.success('Environment deleted', name);
    } catch (err: any) {
      toast.error('Delete failed', err.message);
    }
  };

  const parseVariablesInput = (text: string): VariableItem[] => {
    const parsedVars: VariableItem[] = [];
    const trimmedInput = text.trim();
    if (!trimmedInput) return parsedVars;

    const inferSecret = (k: string) =>
      /token|secret|password|apikey|api_key|authorization|private/i.test(k);

    try {
      const json = JSON.parse(trimmedInput);
      if (Array.isArray(json.values)) {
        json.values.forEach((item: any) => {
          if (item && item.key) {
            parsedVars.push({
              key: String(item.key).trim(),
              value: String(item.value ?? ''),
              isSecret: item.type === 'secret' || !!item.isSecret || inferSecret(item.key),
              enabled: item.enabled !== false,
            });
          }
        });
      } else if (Array.isArray(json.variables)) {
        json.variables.forEach((item: any) => {
          if (item && item.key) {
            parsedVars.push({
              key: String(item.key).trim(),
              value: String(item.value ?? ''),
              isSecret: !!item.isSecret || inferSecret(item.key),
              enabled: item.enabled !== false,
            });
          }
        });
      } else if (Array.isArray(json)) {
        json.forEach((item: any) => {
          if (item && item.key) {
            parsedVars.push({
              key: String(item.key).trim(),
              value: String(item.value ?? ''),
              isSecret: !!item.isSecret || inferSecret(item.key),
              enabled: item.enabled !== false,
            });
          }
        });
      } else if (typeof json === 'object' && json !== null) {
        Object.entries(json).forEach(([k, v]) => {
          parsedVars.push({
            key: String(k).trim(),
            value: typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''),
            isSecret: inferSecret(k),
            enabled: true,
          });
        });
      }
    } catch {
      const lines = trimmedInput.split(/\r?\n/);
      lines.forEach((line) => {
        const clean = line.trim().replace(/^export\s+/, '');
        if (!clean || clean.startsWith('#')) return;

        let key = '';
        let value = '';
        if (clean.includes('=')) {
          const idx = clean.indexOf('=');
          key = clean.slice(0, idx).trim();
          value = clean.slice(idx + 1).trim();
        } else if (clean.includes(':')) {
          const idx = clean.indexOf(':');
          key = clean.slice(0, idx).trim();
          value = clean.slice(idx + 1).trim();
        }

        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }

        if (key) {
          parsedVars.push({
            key,
            value,
            isSecret: inferSecret(key),
            enabled: true,
          });
        }
      });
    }

    return parsedVars;
  };

  const handleBulkImport = () => {
    const parsedVars = parseVariablesInput(bulkText);
    if (parsedVars.length === 0) {
      toast.error(
        'No valid variables detected',
        'Use KEY=VALUE (.env), KEY: VALUE, or Postman / JSON format.'
      );
      return;
    }

    setEditableVariables((prev) => {
      const existingKeys = new Set(prev.map((v) => v.key.toLowerCase()));
      const toAppend = parsedVars.filter((v) => !existingKeys.has(v.key.toLowerCase()));
      const updatedExisting = prev.map((item) => {
        const match = parsedVars.find((p) => p.key.toLowerCase() === item.key.toLowerCase());
        return match
          ? { ...item, value: match.value, isSecret: match.isSecret, enabled: match.enabled }
          : item;
      });
      return [...updatedExisting, ...toAppend];
    });
    setIsDirty(true);
    setShowBulkModal(false);
    setBulkText('');
    toast.info(
      `Imported ${parsedVars.length} variable${parsedVars.length === 1 ? '' : 's'}`,
      'Click "Save Changes" to persist to PostgreSQL.'
    );
  };

  const handleBulkFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBulkText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleExportDotEnv = () => {
    if (!selectedEnv) return;
    const lines = [
      `# APIForge Environment Export: ${editableName || selectedEnv.name}`,
      `# Generated: ${new Date().toISOString()}`,
      ...editableVariables
        .filter((v) => v.key.trim())
        .map((v) => {
          const prefix = v.enabled ? '' : '# ';
          const escapedVal = v.value.includes(' ') ? `"${v.value}"` : v.value;
          return `${prefix}${v.key}=${escapedVal}`;
        }),
    ];
    const safeSlug = (editableName || selectedEnv.name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    downloadFile(`${safeSlug}.env`, lines.join('\n'), 'text/plain');
    toast.success('Exported .env file');
  };

  const handleExportPostmanEnv = () => {
    if (!selectedEnv) return;
    const postmanEnv = {
      id: selectedEnv.id,
      name: editableName || selectedEnv.name,
      values: editableVariables
        .filter((v) => v.key.trim())
        .map((v) => ({
          key: v.key,
          value: v.value,
          type: v.isSecret ? 'secret' : 'default',
          enabled: v.enabled,
        })),
      _postman_variable_scope: 'environment',
      _postman_exported_at: new Date().toISOString(),
      _postman_exported_using: 'APIForge Enterprise Studio',
    };
    const safeSlug = (editableName || selectedEnv.name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    downloadFile(
      `${safeSlug}.postman_environment.json`,
      JSON.stringify(postmanEnv, null, 2),
      'application/json'
    );
    toast.success('Exported Postman Environment JSON');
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
            <Globe size={22} color="var(--accent)" /> Environments &amp; Secret Vault
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Manage workspace-scoped environments, secret masking, Postman / <code>.env</code> imports &amp; exports, and dynamic runtime variables
          </p>
        </div>

        <button onClick={() => setShowCreateModal(true)} className="btn btn-primary">
          <Plus size={15} /> New Environment
        </button>
      </div>

      {/* Bulk Import Modal */}
      {showBulkModal && (
        <div className="modal-overlay">
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '580px',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2
                style={{
                  fontSize: '16px',
                  fontWeight: 800,
                  color: 'var(--text-main)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <Upload size={18} color="var(--accent)" /> Import Environment Variables
              </h2>
              <span style={{ fontSize: '11px', color: 'var(--accent)', fontWeight: 700 }}>
                .env / JSON / Postman Environment
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--code-bg)',
                border: '1px dashed var(--border-color)',
              }}
            >
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Upload a <code>.env</code> or <code>.postman_environment.json</code> file:
              </span>
              <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                <Upload size={13} /> Choose File
                <input
                  type="file"
                  accept=".env,.json,.txt"
                  onChange={handleBulkFileUpload}
                  style={{ display: 'none' }}
                />
              </label>
            </div>

            <textarea
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={`baseUrl=https://api.staging.example.com\napiVersion=v2\nauthToken=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...\ntimeoutMs=15000`}
              rows={9}
              className="form-input font-mono"
              style={{ fontSize: '12px', color: 'var(--info)', resize: 'vertical' }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => setShowBulkModal(false)} className="btn btn-secondary">
                Cancel
              </button>
              <button onClick={handleBulkImport} className="btn btn-primary">
                Parse &amp; Merge Variables
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Environment Modal */}
      {showCreateModal && (
        <div className="modal-overlay">
          <div
            className="glass-panel"
            style={{
              width: '100%',
              maxWidth: '600px',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <h2 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-main)' }}>
              Create New Environment
            </h2>
            <div>
              <label
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
                  display: 'block',
                  marginBottom: '6px',
                }}
              >
                Environment Name
              </label>
              <input
                type="text"
                value={envName}
                onChange={(e) => setEnvName(e.target.value)}
                placeholder="e.g. Local Dev, QA Staging, Production Gateway"
                className="form-input"
              />
            </div>

            <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--warning)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={isProd}
                  onChange={(e) => setIsProd(e.target.checked)}
                  style={{ accentColor: 'var(--danger)' }}
                />
                Production Environment (Enable Safe Mode Guard)
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--info)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={isDefaultNew}
                  onChange={(e) => setIsDefaultNew(e.target.checked)}
                  style={{ accentColor: 'var(--info)' }}
                />
                Set as Workspace Default
              </label>
            </div>

            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '8px',
                }}
              >
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--accent)' }}>
                  Initial Variables ({newEnvVars.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setNewEnvVars([
                      ...newEnvVars,
                      { key: '', value: '', isSecret: false, enabled: true },
                    ])
                  }
                  className="btn btn-secondary btn-sm"
                  style={{ fontSize: '11px', padding: '3px 8px' }}
                >
                  <Plus size={12} /> Add Row
                </button>
              </div>

              <div
                style={{
                  maxHeight: '200px',
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                {newEnvVars.map((v, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1.2fr 1.6fr 78px 30px',
                      gap: '6px',
                      alignItems: 'center',
                    }}
                  >
                    <input
                      type="text"
                      placeholder="Key (e.g. baseUrl)"
                      value={v.key}
                      onChange={(e) =>
                        setNewEnvVars(
                          newEnvVars.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item
                          )
                        )
                      }
                      className="form-input font-mono"
                      style={{ fontSize: '11px', height: '32px' }}
                    />
                    <input
                      type="text"
                      placeholder="Value"
                      value={v.value}
                      onChange={(e) =>
                        setNewEnvVars(
                          newEnvVars.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value } : item
                          )
                        )
                      }
                      className="form-input font-mono"
                      style={{ fontSize: '11px', height: '32px' }}
                    />
                    <label
                      style={{
                        fontSize: '10.5px',
                        color: 'var(--text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={v.isSecret}
                        onChange={(e) =>
                          setNewEnvVars(
                            newEnvVars.map((item, i) =>
                              i === idx ? { ...item, isSecret: e.target.checked } : item
                            )
                          )
                        }
                        style={{ accentColor: '#a855f7' }}
                      />
                      Secret
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewEnvVars(newEnvVars.filter((_, i) => i !== idx))}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--danger)',
                        cursor: 'pointer',
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => setShowCreateModal(false)} className="btn btn-secondary">
                Cancel
              </button>
              <button onClick={handleCreateEnv} className="btn btn-primary">
                Create Environment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid: Environments List + Variables Editor */}
      <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: '20px' }}>
        {/* Left Sidebar */}
        <div className="glass-card flex-col" style={{ gap: '8px', padding: '16px', height: 'fit-content' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px 4px' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 800,
                color: 'var(--text-dim)',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
              }}
            >
              Environments ({environments.length})
            </span>
          </div>

          {environments.length === 0 && (
            <div style={{ padding: '16px 8px', fontSize: '12px', color: 'var(--text-dim)', textAlign: 'center' }}>
              No environments yet in this workspace.
            </div>
          )}

          {environments.map((env) => {
            const isSelected = selectedEnvId === env.id;
            const isHeaderActive = activeEnvironmentId === env.id;
            return (
              <div
                key={env.id}
                onClick={() => setSelectedEnvId(env.id)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: isSelected ? 'rgba(99, 102, 241, 0.22)' : 'var(--bg-inset)',
                  border: isSelected ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                  color: isSelected ? 'var(--text-main)' : 'var(--text-secondary)',
                  transition: 'all 0.15s',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span
                    title={isHeaderActive ? 'Currently Active Environment' : 'Inactive'}
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      flexShrink: 0,
                      background: isHeaderActive ? 'var(--success)' : 'var(--text-dim)',
                      boxShadow: isHeaderActive ? '0 0 8px var(--success)' : 'none',
                    }}
                  />
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {env.name}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                  {env.isDefault && (
                    <span title="Workspace Default">
                      <Star size={12} color="var(--warning)" fill="var(--warning)" />
                    </span>
                  )}
                  {env.isProduction && (
                    <span
                      style={{
                        fontSize: '9px',
                        fontWeight: 800,
                        padding: '1px 5px',
                        borderRadius: '4px',
                        background: 'rgba(239, 68, 68, 0.25)',
                        color: 'var(--danger)',
                      }}
                    >
                      PROD
                    </span>
                  )}
                  <span
                    style={{
                      fontSize: '10px',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      background: 'rgba(0,0,0,0.35)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {env.variables?.length || 0}
                  </span>
                </div>
              </div>
            );
          })}

          <button
            onClick={() => setShowCreateModal(true)}
            className="btn btn-secondary btn-sm"
            style={{ marginTop: '8px', width: '100%', justifyContent: 'center' }}
          >
            <Plus size={13} /> Add Environment
          </button>

          {/* Dynamic Variables Cheat Sheet */}
          <div
            style={{
              marginTop: '12px',
              padding: '12px',
              borderRadius: '10px',
              background: 'var(--code-bg)',
              border: '1px solid var(--border-color)',
            }}
          >
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                color: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                marginBottom: '6px',
              }}
            >
              <Sparkles size={12} /> Built-In Dynamic Tokens
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '10.5px', color: 'var(--text-muted)' }}>
              <div><code style={{ color: 'var(--info)' }}>{'{{$uuid}}'}</code> — Random UUID v4</div>
              <div><code style={{ color: 'var(--info)' }}>{'{{$timestamp}}'}</code> — Unix epoch sec</div>
              <div><code style={{ color: 'var(--info)' }}>{'{{$isoTimestamp}}'}</code> — ISO-8601 UTC</div>
              <div><code style={{ color: 'var(--info)' }}>{'{{$randomInt}}'}</code> — Random integer</div>
              <div><code style={{ color: 'var(--info)' }}>{'{{$randomEmail}}'}</code> — QA test email</div>
            </div>
          </div>
        </div>

        {/* Right Panel: Variables Editor */}
        <div className="glass-card flex-col" style={{ gap: '16px', padding: '24px' }}>
          {selectedEnv ? (
            <>
              {/* Environment Top Header & Metadata Controls */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  borderBottom: '1px solid var(--border-color)',
                  paddingBottom: '16px',
                  flexWrap: 'wrap',
                  gap: '14px',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minWidth: '240px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Edit3 size={14} color="var(--accent)" />
                    <input
                      type="text"
                      value={editableName}
                      onChange={(e) => {
                        setEditableName(e.target.value);
                        setIsDirty(true);
                      }}
                      className="form-input"
                      style={{
                        fontSize: '16px',
                        fontWeight: 800,
                        height: '36px',
                        maxWidth: '340px',
                        background: 'var(--bg-inset)',
                      }}
                    />
                    {activeEnvironmentId === selectedEnv.id ? (
                      <span className="badge badge-passed" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <CheckCircle2 size={11} /> Active in Workspace
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveEnvironmentId(selectedEnv.id);
                          toast.success('Active environment switched', selectedEnv.name);
                        }}
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: '11px', borderColor: 'var(--success)', color: 'var(--success)' }}
                      >
                        Set Active
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '18px', flexWrap: 'wrap' }}>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12px',
                        color: editableIsProd ? 'var(--danger)' : 'var(--text-muted)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={editableIsProd}
                        onChange={(e) => {
                          setEditableIsProd(e.target.checked);
                          setIsDirty(true);
                        }}
                        style={{ accentColor: 'var(--danger)' }}
                      />
                      <Shield size={13} /> Production Safe Mode
                    </label>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12px',
                        color: editableIsDefault ? 'var(--warning)' : 'var(--text-muted)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={editableIsDefault}
                        onChange={(e) => {
                          setEditableIsDefault(e.target.checked);
                          setIsDirty(true);
                        }}
                        style={{ accentColor: 'var(--warning)' }}
                      />
                      <Star size={13} /> Default Environment
                    </label>
                  </div>
                </div>

                {/* Action Toolbar */}
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setShowBulkModal(true)}
                    className="btn btn-secondary btn-sm"
                    title="Import .env or Postman Environment JSON"
                  >
                    <Upload size={13} /> Import (.env / JSON)
                  </button>

                  <button
                    type="button"
                    onClick={handleExportDotEnv}
                    className="btn btn-secondary btn-sm"
                    title="Download as .env file"
                  >
                    <Download size={13} /> .env
                  </button>

                  <button
                    type="button"
                    onClick={handleExportPostmanEnv}
                    className="btn btn-secondary btn-sm"
                    title="Download as Postman Environment JSON"
                  >
                    <Download size={13} /> Postman JSON
                  </button>

                  <button
                    type="button"
                    onClick={handleDuplicateEnvironment}
                    className="btn btn-secondary btn-sm"
                    title="Clone environment"
                  >
                    <Copy size={13} /> Clone
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveEnvironment}
                    disabled={isSaving}
                    className="btn btn-primary btn-sm"
                  >
                    <Save size={13} />
                    {isSaving ? 'Saving...' : isDirty ? 'Save Changes *' : 'Save Changes'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteEnvironment(selectedEnv.id, selectedEnv.name)}
                    className="btn btn-secondary btn-sm"
                    style={{ color: 'var(--danger)', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                    title="Delete environment"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {/* Search & Quick Controls */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ position: 'relative', flex: 1, maxWidth: '320px' }}>
                  <Search
                    size={14}
                    color="var(--text-dim)"
                    style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter variables by key or value..."
                    className="form-input"
                    style={{ paddingLeft: '32px', height: '32px', fontSize: '12px' }}
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setRevealAllSecrets(!revealAllSecrets)}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px' }}
                  >
                    {revealAllSecrets ? <EyeOff size={13} /> : <Eye size={13} />}
                    {revealAllSecrets ? 'Mask Secrets' : 'Reveal All Secrets'}
                  </button>

                  <button
                    type="button"
                    onClick={handleAddVariable}
                    className="btn btn-secondary btn-sm"
                    style={{
                      background: 'rgba(99, 102, 241, 0.16)',
                      color: 'var(--accent)',
                      borderColor: 'var(--primary)',
                      fontSize: '11px',
                    }}
                  >
                    <Plus size={13} /> Add Variable
                  </button>
                </div>
              </div>

              {/* Variables Table */}
              <div className="table-wrapper" style={{ overflowX: 'auto' }}>
                <table className="custom-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '50px', textAlign: 'center' }}>Active</th>
                      <th style={{ width: '240px' }}>Variable Key</th>
                      <th>Current Value</th>
                      <th style={{ width: '120px' }}>Sensitivity</th>
                      <th style={{ width: '90px', textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredVariables.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-dim)' }}>
                          {editableVariables.length === 0
                            ? 'No variables configured yet. Click "+ Add Variable" or "Import (.env / JSON)".'
                            : 'No variables match your search filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredVariables.map(({ item: v, index: idx }) => {
                        const rowKey = v.id || `row_${idx}`;
                        const isSecretMasked = v.isSecret && !revealAllSecrets && !showSecret[rowKey];

                        return (
                          <tr key={rowKey} style={{ opacity: v.enabled ? 1 : 0.55 }}>
                            <td style={{ textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={v.enabled}
                                onChange={(e) => handleUpdateVariable(idx, 'enabled', e.target.checked)}
                                style={{ accentColor: 'var(--success)', cursor: 'pointer' }}
                              />
                            </td>

                            <td>
                              <input
                                type="text"
                                value={v.key}
                                onChange={(e) => handleUpdateVariable(idx, 'key', e.target.value)}
                                placeholder="e.g. baseUrl, apiKey, version"
                                className="form-input font-mono"
                                style={{
                                  height: '32px',
                                  fontSize: '12px',
                                  fontWeight: 700,
                                  color: 'var(--info)',
                                }}
                              />
                            </td>

                            <td>
                              <input
                                type={isSecretMasked ? 'password' : 'text'}
                                value={v.value}
                                onChange={(e) => handleUpdateVariable(idx, 'value', e.target.value)}
                                placeholder="Variable value..."
                                className="form-input font-mono"
                                style={{ height: '32px', fontSize: '12px', color: 'var(--text-secondary)' }}
                              />
                            </td>

                            <td>
                              <button
                                type="button"
                                onClick={() => handleUpdateVariable(idx, 'isSecret', !v.isSecret)}
                                style={{
                                  background: v.isSecret
                                    ? 'rgba(168, 85, 247, 0.16)'
                                    : 'rgba(100, 116, 139, 0.14)',
                                  color: v.isSecret ? 'var(--purple)' : 'var(--text-secondary)',
                                  border: `1px solid ${
                                    v.isSecret ? 'rgba(168, 85, 247, 0.35)' : 'rgba(100, 116, 139, 0.3)'
                                  }`,
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                {v.isSecret ? '🔒 SECRET' : '📄 DEFAULT'}
                              </button>
                            </td>

                            <td style={{ textAlign: 'center' }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                                {v.isSecret && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowSecret((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))
                                    }
                                    style={{
                                      background: 'transparent',
                                      border: 'none',
                                      color: 'var(--text-muted)',
                                      cursor: 'pointer',
                                      padding: '3px',
                                    }}
                                    title={showSecret[rowKey] ? 'Mask Value' : 'Reveal Value'}
                                  >
                                    {showSecret[rowKey] ? <EyeOff size={14} /> : <Eye size={14} />}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(`{{${v.key}}}`);
                                    toast.info(`Copied {{${v.key}}}`);
                                  }}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--text-muted)',
                                    cursor: 'pointer',
                                    padding: '3px',
                                  }}
                                  title="Copy {{variable}} reference"
                                >
                                  <Copy size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVariable(idx)}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--danger)',
                                    cursor: 'pointer',
                                    padding: '3px',
                                  }}
                                  title="Delete Variable"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Footer Save Bar */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: '10px',
                  borderTop: '1px solid var(--border-color)',
                }}
              >
                <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  {editableVariables.length} variable{editableVariables.length === 1 ? '' : 's'} ({editableVariables.filter((v) => v.isSecret).length} secret)
                  {isDirty && <span style={{ color: 'var(--warning)', marginLeft: '8px', fontWeight: 700 }}>• Unsaved changes</span>}
                </span>

                <button
                  type="button"
                  onClick={handleSaveEnvironment}
                  disabled={isSaving}
                  className="btn btn-primary btn-sm"
                >
                  <Check size={13} />
                  {isSaving ? 'Saving...' : 'Save Environment'}
                </button>
              </div>
            </>
          ) : (
            <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>
              <Globe size={36} color="var(--text-dim)" style={{ margin: '0 auto 12px' }} />
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '6px' }}>
                No Environment Selected
              </h3>
              <p style={{ fontSize: '12.5px', marginBottom: '16px' }}>
                Create an environment to manage base URLs, API tokens, and dynamic environment variables.
              </p>
              <button onClick={() => setShowCreateModal(true)} className="btn btn-primary btn-sm">
                <Plus size={14} /> Create First Environment
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
