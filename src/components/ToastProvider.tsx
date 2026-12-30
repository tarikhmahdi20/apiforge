'use client';

import React, { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
}

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ToastContextValue {
  toast: {
    success: (title: string, description?: string) => void;
    error: (title: string, description?: string) => void;
    info: (title: string, description?: string) => void;
    warning: (title: string, description?: string) => void;
  };
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (val: boolean) => void;
  } | null>(null);

  const theme = useAppStore((s) => s.settings.theme);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme || 'dark');
    }
  }, [theme]);

  const pushToast = useCallback((type: ToastType, title: string, description?: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, type, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Stable, so it can be listed in hook dependencies.
  const toast = useMemo(
    () => ({
      success: (title: string, description?: string) => pushToast('success', title, description),
      error: (title: string, description?: string) => pushToast('error', title, description),
      info: (title: string, description?: string) => pushToast('info', title, description),
      warning: (title: string, description?: string) => pushToast('warning', title, description),
    }),
    [pushToast]
  );

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmState({ options, resolve });
    });
  }, []);

  const handleConfirmClose = (accepted: boolean) => {
    if (confirmState) {
      confirmState.resolve(accepted);
      setConfirmState(null);
    }
  };

  return (
    <ToastContext.Provider value={{ toast, confirm }}>
      {children}

      {/* Floating Toast Stack */}
      <div
        style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          maxWidth: '400px',
          width: 'calc(100vw - 40px)',
          pointerEvents: 'none',
        }}
      >
        {toasts.map((item) => {
          const borderMap: Record<ToastType, string> = {
            success: 'rgba(16, 185, 129, 0.45)',
            error: 'rgba(239, 68, 68, 0.45)',
            warning: 'rgba(245, 158, 11, 0.45)',
            info: 'rgba(99, 102, 241, 0.45)',
          };
          const iconMap: Record<ToastType, React.ReactNode> = {
            success: <CheckCircle2 size={18} color="var(--success)" />,
            error: <AlertCircle size={18} color="var(--danger)" />,
            warning: <AlertTriangle size={18} color="var(--warning)" />,
            info: <Info size={18} color="var(--primary)" />,
          };

          return (
            <div
              key={item.id}
              style={{
                pointerEvents: 'auto',
                background: 'var(--bg-inset)',
                border: `1px solid ${borderMap[item.type]}`,
                borderRadius: '12px',
                padding: '12px 14px',
                boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                color: 'var(--text-main)',
              }}
            >
              <div style={{ marginTop: '1px', flexShrink: 0 }}>{iconMap[item.type]}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '12.5px', fontWeight: 700, lineHeight: 1.35 }}>
                  {item.title}
                </div>
                {item.description && (
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: 'var(--text-muted)',
                      marginTop: '3px',
                      wordBreak: 'break-word',
                    }}
                  >
                    {item.description}
                  </div>
                )}
              </div>
              <button
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== item.id))}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-dim)',
                  cursor: 'pointer',
                  padding: '2px',
                }}
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Global Async Confirmation Dialog */}
      {confirmState && (
        <div className="modal-overlay" style={{ zIndex: 10000 }}>
          <div
            className="glass-panel"
            style={{ width: '100%', maxWidth: '440px', padding: '24px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <AlertTriangle
                size={22}
                color={confirmState.options.danger ? 'var(--danger)' : 'var(--warning)'}
              />
              <h3 style={{ fontSize: '16px', fontWeight: 800 }}>
                {confirmState.options.title}
              </h3>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: '20px' }}>
              {confirmState.options.message}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => handleConfirmClose(false)}
                className="btn btn-secondary"
              >
                {confirmState.options.cancelLabel || 'Cancel'}
              </button>
              <button
                onClick={() => handleConfirmClose(true)}
                className={confirmState.options.danger ? 'btn btn-danger' : 'btn btn-primary'}
                style={
                  confirmState.options.danger
                    ? { background: '#dc2626', color: 'white' }
                    : undefined
                }
              >
                {confirmState.options.confirmLabel || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      toast: {
        success: (t: string) => console.log(t),
        error: (t: string) => console.error(t),
        info: (t: string) => console.info(t),
        warning: (t: string) => console.warn(t),
      },
      confirm: async (opts: ConfirmOptions) => window.confirm(opts.message),
    };
  }
  return ctx;
}

