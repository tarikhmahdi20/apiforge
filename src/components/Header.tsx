'use client';

import React, { useEffect, useState } from 'react';
import { Search, Globe, Layers, Upload, Sun, Moon, Plus, X, Menu } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useToast } from '@/components/ToastProvider';

export default function Header() {
  const { toast } = useToast();
  const workspaces = useAppStore((s) => s.workspaces);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const setActiveWorkspaceId = useAppStore((s) => s.setActiveWorkspaceId);
  const fetchWorkspaces = useAppStore((s) => s.fetchWorkspaces);
  const createWorkspace = useAppStore((s) => s.createWorkspace);

  const environments = useAppStore((s) => s.environments);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const setActiveEnvironmentId = useAppStore((s) => s.setActiveEnvironmentId);
  const fetchEnvironments = useAppStore((s) => s.fetchEnvironments);

  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const toggleMobileSidebar = useAppStore((s) => s.toggleMobileSidebar);

  const [showNewWsModal, setShowNewWsModal] = useState(false);
  const [newWsName, setNewWsName] = useState('');

  useEffect(() => {
    fetchWorkspaces();
    fetchEnvironments();
  }, [fetchWorkspaces, fetchEnvironments]);

  const activeEnv = environments.find((e) => e.id === activeEnvironmentId);

  const handleCreateWs = async () => {
    if (!newWsName.trim()) return;
    const created = await createWorkspace(newWsName.trim());
    if (created) {
      toast.success('Workspace Created', `Switched to "${created.name}"`);
      setNewWsName('');
      setShowNewWsModal(false);
    }
  };

  return (
    <>
      <header className="topbar">
        {/* Mobile Menu & Global Command Palette Trigger */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          <button
            type="button"
            onClick={toggleMobileSidebar}
            className="btn btn-secondary btn-sm md:hidden shrink-0"
            style={{ padding: '6px 8px' }}
            title="Toggle Menu"
          >
            <Menu size={16} />
          </button>
          <div
            className="search-box"
            onClick={() => setCommandPaletteOpen(true)}
            style={{ cursor: 'pointer' }}
          >
            <Search size={15} className="search-icon" />
            <input
              type="text"
              readOnly
              placeholder="Search endpoints, collections... (Ctrl+K)"
              style={{ cursor: 'pointer' }}
            />
          </div>
        </div>

        {/* Right Controls */}
        <div className="topbar-controls">
          {/* Quick Universal Collection Import Button */}
          <button
            type="button"
            onClick={() => openImportModal(null)}
            className="btn btn-primary btn-sm topbar-import"
            title="Import Postman, OpenAPI YAML/JSON, or cURL Collection"
          >
            <Upload size={13} /> <span className="hidden sm:inline">Import Collection</span><span className="sm:hidden">Import</span>
          </button>

          {/* Global Environment Selector */}
          <div className="env-badge">
            <Globe size={15} color="var(--accent)" />
            <span className="hidden sm:inline" style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Env:</span>
            <select
              aria-label="Environment"
              value={activeEnvironmentId || ''}
              onChange={(e) => setActiveEnvironmentId(e.target.value || null)}
              className="env-select"
            >
              <option value="" style={{ background: 'var(--bg-inset)', color: 'var(--text-main)' }}>
                No Environment
              </option>
              {environments.map((env) => (
                <option
                  key={env.id}
                  value={env.id}
                  style={{ background: 'var(--bg-inset)', color: 'var(--text-main)' }}
                >
                  {env.name} {env.isProduction ? '⚠️ (Prod)' : ''}
                </option>
              ))}
            </select>

            {activeEnv?.isProduction && (
              <span
                style={{
                  background: 'rgba(239, 68, 68, 0.2)',
                  color: 'var(--danger)',
                  fontSize: '10px',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  fontWeight: 700,
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                }}
              >
                PROD
              </span>
            )}
          </div>

          {/* Workspace Switcher */}
          <div className="env-badge">
            <Layers size={15} color="var(--success)" />
            <select
              aria-label="Workspace"
              value={activeWorkspaceId}
              onChange={(e) => {
                if (e.target.value === '__create_new__') {
                  setShowNewWsModal(true);
                } else {
                  setActiveWorkspaceId(e.target.value);
                }
              }}
              className="env-select"
            >
              {workspaces.map((ws) => (
                <option
                  key={ws.id}
                  value={ws.id}
                  style={{ background: 'var(--bg-inset)', color: 'var(--text-main)' }}
                >
                  {ws.name}
                </option>
              ))}
              <option
                value="__create_new__"
                style={{ background: 'var(--bg-inset)', color: 'var(--accent)', fontWeight: 700 }}
              >
                + Create New Workspace...
              </option>
            </select>
          </div>

          {/* Light / Dark Theme Toggle */}
          <button
            type="button"
            onClick={() =>
              updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
            className="btn btn-secondary btn-sm"
            title="Toggle Light / Dark Theme"
            style={{ padding: '7px 9px' }}
          >
            {settings.theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      {/* Quick Create Workspace Modal */}
      {showNewWsModal && (
        <div className="modal-overlay" style={{ zIndex: 999 }}>
          <div className="glass-panel" style={{ width: '100%', maxWidth: '400px', padding: '22px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '14px',
              }}
            >
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>Create New Workspace</h3>
              <button
                onClick={() => setShowNewWsModal(false)}
                className="btn btn-secondary btn-sm"
              >
                <X size={13} />
              </button>
            </div>
            <input
              autoFocus
              type="text"
              className="form-input"
              placeholder="e.g., Payments Platform v3"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateWs()}
              style={{ marginBottom: '14px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                onClick={() => setShowNewWsModal(false)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button onClick={handleCreateWs} className="btn btn-primary">
                <Plus size={14} /> Create Workspace
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
