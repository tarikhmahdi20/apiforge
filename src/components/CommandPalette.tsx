'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  FolderTree,
  Send,
  GitCompare,
  PlaySquare,
  Upload,
  Globe,
  Server,
  FileText,
  Settings,
  Sun,
  Moon,
  X,
  Gauge,
  Radio,
  FileCheck2,
  CalendarClock,
  ShieldCheck,
  ArrowLeftRight,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

export default function CommandPalette() {
  const router = useRouter();
  const isOpen = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const activeWorkspaceId = useAppStore((s) => s.activeWorkspaceId);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{
    collections: any[];
    requests: any[];
    environments: any[];
    suites: any[];
    mocks: any[];
  }>({ collections: [], requests: [], environments: [], suites: [], mocks: [] });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useAppStore.getState().commandPaletteOpen);
      } else if (e.key === 'Escape' && useAppStore.getState().commandPaletteOpen) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [setOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (!query.trim()) {
      setResults({ collections: [], requests: [], environments: [], suites: [], mocks: [] });
      return;
    }

    const timer = setTimeout(() => {
      fetch(
        `/api/search?q=${encodeURIComponent(query.trim())}&workspaceId=${encodeURIComponent(
          activeWorkspaceId
        )}`
      )
        .then((r) => r.json())
        .then((data) => {
          if (data && !data.error) setResults(data);
        })
        .catch(() => {});
    }, 180);

    return () => clearTimeout(timer);
  }, [query, isOpen, activeWorkspaceId]);

  const quickActions = useMemo(
    () => [
      ...([['Open Performance Tests', '/performance', Gauge], ['Open API Contracts', '/contracts', FileCheck2], ['Open Realtime Client (WebSocket / SSE)', '/realtime', Radio], ['Open Permission Tests', '/permission-tests', ShieldCheck], ['Open Schedules', '/schedules', CalendarClock], ['Compare Test Runs', '/run-comparison', ArrowLeftRight]] as const).map(([label, path, icon]) => ({
        label,
        icon,
        run: () => {
          setOpen(false);
          router.push(path);
        },
      })),
      {
        label: 'Import API Collection (Postman / OpenAPI / cURL)',
        icon: Upload,
        run: () => {
          setOpen(false);
          openImportModal(null);
        },
      },
      {
        label: 'Open API Collections & Editable cURL Studio',
        icon: FolderTree,
        run: () => {
          setOpen(false);
          router.push('/collections');
        },
      },
      {
        label: 'Open Single API Request Tester',
        icon: Send,
        run: () => {
          setOpen(false);
          router.push('/api-testing');
        },
      },
      {
        label: 'Open API Parity Comparator',
        icon: GitCompare,
        run: () => {
          setOpen(false);
          router.push('/api-comparator');
        },
      },
      {
        label: 'Open Live Streaming Collection Runner',
        icon: PlaySquare,
        run: () => {
          setOpen(false);
          router.push('/collection-runner');
        },
      },
      {
        label: 'Open Environments & Secrets Vault',
        icon: Globe,
        run: () => {
          setOpen(false);
          router.push('/environments');
        },
      },
      {
        label: 'Open Dynamic Mock Server',
        icon: Server,
        run: () => {
          setOpen(false);
          router.push('/mock-server');
        },
      },
      {
        label: 'Open Executive QA Reports',
        icon: FileText,
        run: () => {
          setOpen(false);
          router.push('/reports');
        },
      },
      {
        label: `Switch Theme to ${settings.theme === 'dark' ? 'Light' : 'Dark'} Mode`,
        icon: settings.theme === 'dark' ? Sun : Moon,
        run: () => {
          updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
          setOpen(false);
        },
      },
      {
        label: 'Open Platform Settings & Database Health',
        icon: Settings,
        run: () => {
          setOpen(false);
          router.push('/settings');
        },
      },
    ],
    [router, setOpen, openImportModal, settings.theme, updateSettings]
  );

  const filteredQuickActions = useMemo(() => {
    if (!query.trim()) return quickActions;
    const lq = query.toLowerCase();
    return quickActions.filter((a) => a.label.toLowerCase().includes(lq));
  }, [quickActions, query]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      style={{ alignItems: 'flex-start', paddingTop: '9vh', zIndex: 1001 }}
      onClick={() => setOpen(false)}
    >
      <div
        className="glass-panel"
        style={{ width: '100%', maxWidth: '640px', overflow: 'hidden' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-color)',
          }}
        >
          <Search size={18} color="var(--accent)" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search endpoints, collections, mocks, or run an action..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: 'var(--text-main)',
              fontSize: '14px',
            }}
          />
          <button onClick={() => setOpen(false)} className="btn btn-secondary btn-sm">
            <X size={13} /> ESC
          </button>
        </div>

        {/* Results */}
        <div style={{ maxHeight: '62vh', overflowY: 'auto', padding: '10px' }}>
          {results.requests.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-dim)',
                  padding: '4px 10px',
                }}
              >
                API Endpoints ({results.requests.length})
              </div>
              {results.requests.map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    setOpen(false);
                    router.push(`/api-testing?endpointId=${r.id}`);
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '9px 10px',
                    background: 'transparent',
                    border: 'none',
                    borderRadius: '8px',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                  className="hover:bg-[color:var(--bg-hover)]"
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <span className={`badge badge-${(r.method || 'GET').toLowerCase()}`}>
                      {r.method}
                    </span>
                    <span style={{ fontSize: '12.5px', fontWeight: 600 }}>{r.name}</span>
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
                    {r.collection?.name || ''}
                  </span>
                </button>
              ))}
            </div>
          )}

          {results.collections.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-dim)',
                  padding: '4px 10px',
                }}
              >
                Collections ({results.collections.length})
              </div>
              {results.collections.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setOpen(false);
                    router.push(`/collections?collectionId=${c.id}`);
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '9px 10px',
                    background: 'transparent',
                    border: 'none',
                    borderRadius: '8px',
                    color: 'var(--text-main)',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                  className="hover:bg-[color:var(--bg-hover)]"
                >
                  <FolderTree size={15} color="var(--accent)" />
                  <span style={{ fontSize: '12.5px', fontWeight: 600 }}>{c.name}</span>
                </button>
              ))}
            </div>
          )}

          {filteredQuickActions.length > 0 && (
            <div>
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-dim)',
                  padding: '4px 10px',
                }}
              >
                Quick Studio Actions
              </div>
              {filteredQuickActions.map((act, idx) => {
                const Icon = act.icon;
                return (
                  <button
                    key={idx}
                    onClick={act.run}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '9px 10px',
                      background: 'transparent',
                      border: 'none',
                      borderRadius: '8px',
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: '12.5px',
                    }}
                    className="hover:bg-[color:var(--bg-hover)]"
                  >
                    <Icon size={15} color="var(--accent)" />
                    <span>{act.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

