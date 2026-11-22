'use client';

import React, { useState } from 'react';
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
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

const navSections = [
  {
    title: 'Core Studio',
    items: [
      { name: 'Dashboard', path: '/', icon: LayoutDashboard },
      { name: 'Collections & cURLs', path: '/collections', icon: FolderTree },
      { name: 'API Request Tester', path: '/api-testing', icon: Send },
    ],
  },
  {
    title: 'Parity & Automation',
    items: [
      { name: 'API Parity Comparator', path: '/api-comparator', icon: GitCompare },
      { name: 'Multi-Case Matrix', path: '/api-comparator-multicase', icon: Layers },
      { name: 'Collection Runner', path: '/collection-runner', icon: PlaySquare },
      { name: 'Test Suites', path: '/test-suites', icon: CheckSquare },
      { name: 'cURL Matcher', path: '/curl-matcher', icon: FileCode },
    ],
  },
  {
    title: 'Reporting & Logs',
    items: [
      { name: 'Executive Reports', path: '/reports', icon: FileText },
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
              display: 'flex',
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
            title="Import API Collection (Postman, OpenAPI, cURL)"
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
            background: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ fontSize: '11px', fontWeight: 700, color: '#34d399' }}>
              PostgreSQL Connected
            </div>
            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
              Ctrl+K for Quick Search
            </div>
          </div>
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: '#10b981',
              boxShadow: '0 0 8px #10b981',
            }}
          />
        </div>
      )}
    </aside>
    </>
  );
}
