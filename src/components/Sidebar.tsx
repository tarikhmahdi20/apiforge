'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Send,
  GitCompare,
  Layers,
  PlaySquare,
  FileCode,
  FolderTree,
  Globe,
  CheckSquare,
  FileText,
  History,
  Server,
  BookOpen,
  Settings,
  ChevronLeft,
  ChevronRight,
  Zap,
  Binary,
  Braces,
  Upload,
  X,
  Gauge,
  Radio,
  FileCheck2,
  CalendarClock,
  ShieldCheck,
  ArrowLeftRight,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

const navSections = [
  {
    title: 'Core Studio',
    items: [
      { name: 'Dashboard', path: '/', icon: LayoutDashboard },
      { name: 'Collections & cURLs', path: '/collections', icon: FolderTree },
      { name: 'API Request Tester', path: '/api-testing', icon: Send },
      { name: 'Realtime Client', path: '/realtime', icon: Radio },
    ],
  },
  {
    title: 'Parity & Automation',
    items: [
      { name: 'API Parity Comparator', path: '/api-comparator', icon: GitCompare },
      { name: 'Multi-Case Matrix', path: '/api-comparator-multicase', icon: Layers },
      { name: 'Collection Runner', path: '/collection-runner', icon: PlaySquare },
      { name: 'Test Suites', path: '/test-suites', icon: CheckSquare },
      { name: 'Performance Tests', path: '/performance', icon: Gauge },
      { name: 'API Contracts', path: '/contracts', icon: FileCheck2 },
      { name: 'Permission Tests', path: '/permission-tests', icon: ShieldCheck },
      { name: 'Schedules', path: '/schedules', icon: CalendarClock },
      { name: 'cURL Matcher', path: '/curl-matcher', icon: FileCode },
    ],
  },
  {
    title: 'Reporting & Logs',
    items: [
      { name: 'Executive Reports', path: '/reports', icon: FileText },
      { name: 'Compare Runs', path: '/run-comparison', icon: ArrowLeftRight },
      { name: 'History & Audit Log', path: '/execution-history', icon: History },
    ],
  },
  {
    title: 'Environments & Mocks',
    items: [
      { name: 'Environments', path: '/environments', icon: Globe },
      { name: 'Mock Server', path: '/mock-server', icon: Server },
      { name: 'API Documentation', path: '/api-documentation', icon: BookOpen },
    ],
  },
  {
    title: 'Developer Utilities',
    items: [
      { name: 'JSON Beautifier & Diff', path: '/json-beautifier', icon: Braces },
      { name: 'Base64, URL & JWT', path: '/json-encoder', icon: Binary },
      { name: 'Platform Settings', path: '/settings', icon: Settings },
    ],
  },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const openImportModal = useAppStore((s) => s.openImportModal);
  const mobileSidebarOpen = useAppStore((s) => s.mobileSidebarOpen);
  const setMobileSidebarOpen = useAppStore((s) => s.setMobileSidebarOpen);
  const [user, setUser] = useState<{ name: string; role: string } | null>(null);
  const [database, setDatabase] = useState<'checking' | 'connected' | 'unavailable'>('checking');

  useEffect(() => {
    const check = () => fetch('/api/system/health').then(async (r) => {
      setDatabase(r.ok ? 'connected' : 'unavailable');
      if (r.ok) setUser((await r.json()).user);
    }).catch(() => setDatabase('unavailable'));
    check();
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, []);
  const statusColor = { checking: 'var(--text-dim)', connected: 'var(--success)', unavailable: 'var(--danger)' }[database];

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/65 backdrop-blur-sm z-40 md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}
      <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileSidebarOpen ? 'mobile-open' : ''}`}>
        {/* Brand Header */}
        <div className="sidebar-header">
          {!collapsed ? (
            <div className="brand-logo">
              <div className="brand-icon">
                <Zap size={20} />
              </div>
              <div className="brand-text">
                <h1>APIForge</h1>
                <p>ENTERPRISE STUDIO</p>
              </div>
            </div>
          ) : (
            <div className="brand-icon" style={{ margin: '0 auto' }}>
              <Zap size={18} />
            </div>
          )}
          {/* Mobile close button */}
          <button
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: '4px',
              borderRadius: '6px',
              alignItems: 'center',
            }}
            title="Close Menu"
          >
            <X size={18} />
          </button>
          {/* Desktop collapse toggle */}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="hidden md:flex"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: '4px',
              borderRadius: '6px',
              alignItems: 'center',
            }}
            title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        </div>

        {/* Quick Import CTA */}
        <div style={{ padding: '10px 10px 2px 10px' }}>
          <button
            type="button"
            onClick={() => {
              setMobileSidebarOpen(false);
              openImportModal(null);
            }}
            className="btn btn-primary"
            style={{ width: '100%', padding: collapsed ? '8px' : '9px 12px' }}
            title="Import API Collection"
          >
            <Upload size={15} style={{ flexShrink: 0 }} />
            {!collapsed && <span>Import Collection</span>}
          </button>
        </div>

        {/* Grouped Navigation List */}
        <nav className="sidebar-nav">
          {navSections.map((section) => (
            <div key={section.title}>
              {!collapsed && <div className="nav-section-title">{section.title}</div>}
              {section.items.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.path;

                return (
                  <Link
                    key={item.path}
                    href={item.path}
                    onClick={() => setMobileSidebarOpen(false)}
                    className={`nav-link ${isActive ? 'active' : ''}`}
                    title={item.name}
                  >
                    <Icon size={17} style={{ flexShrink: 0 }} />
                    {!collapsed && <span>{item.name}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

      {/* Clean Status Footer */}
      {!collapsed && (
        <div
          style={{
            margin: '8px 12px 12px 12px',
            padding: '10px 12px',
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ fontSize: '11px', fontWeight: 700, color: statusColor }} role="status">
              {{ checking: 'Checking database', connected: 'Database connected', unavailable: 'Database unavailable' }[database]}
            </div>
            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
              {user ? `${user.name}, ${user.role.toLowerCase()}` : 'Ctrl+K for Quick Search'}
            </div>
          </div>
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: statusColor,
            }}
          />
        </div>
      )}
    </aside>
    </>
  );
}
