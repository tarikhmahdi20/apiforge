'use client';

import React, { useMemo, useState } from 'react';
import { Braces, Minimize2, Copy, Check, AlertCircle } from 'lucide-react';
import { extractVariableReferences } from '@/lib/variable-replacer';

interface CodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  language?: 'json' | 'javascript' | 'shell' | 'text';
  placeholder?: string;
  readOnly?: boolean;
  minHeight?: string;
  maxHeight?: string;
  variables?: Record<string, string>;
  label?: string;
}

export default function CodeEditor({
  value,
  onChange,
  language = 'json',
  placeholder = '',
  readOnly = false,
  minHeight = '180px',
  maxHeight = '420px',
  variables = {},
  label,
}: CodeEditorProps) {
  const [copied, setCopied] = useState(false);

  const linesCount = useMemo(() => {
    const count = (value || '').split('\n').length;
    return Math.max(count, 1);
  }, [value]);

  const jsonError = useMemo(() => {
    if (language !== 'json' || !value || !value.trim()) return null;
    // Allow {{variable}} tokens in JSON without flagging false syntax errors
    const sanitized = value.replace(/"?\{\{[^}]+\}\}"?/g, '"__var__"');
    try {
      JSON.parse(sanitized);
      return null;
    } catch (e: any) {
      return e.message || 'Invalid JSON';
    }
  }, [value, language]);

  const varRefs = useMemo(() => {
    return extractVariableReferences(value || '', variables);
  }, [value, variables]);

  const handleFormat = () => {
    if (!onChange || !value.trim()) return;
    try {
      const parsed = JSON.parse(value);
      onChange(JSON.stringify(parsed, null, 2));
    } catch {
      // Keep original if unparseable
    }
  };

  const handleMinify = () => {
    if (!onChange || !value.trim()) return;
    try {
      const parsed = JSON.parse(value);
      onChange(JSON.stringify(parsed));
    } catch {}
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(value || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !onChange) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextVal = value.substring(0, start) + '  ' + value.substring(end);
      onChange(nextVal);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  return (
    <div
      style={{
        border: '1px solid var(--border-color)',
        borderRadius: '10px',
        overflow: 'hidden',
        background: 'var(--code-bg)',
      }}
    >
      {/* Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          background: 'var(--bg-inset)',
          borderBottom: '1px solid var(--border-color)',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            style={{
              fontSize: '10.5px',
              fontWeight: 700,
              textTransform: 'uppercase',
              color: 'var(--text-muted)',
              letterSpacing: '0.5px',
            }}
          >
            {label || language.toUpperCase()}
          </span>
          {language === 'json' && value.trim() !== '' && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 600,
                padding: '1px 6px',
                borderRadius: '4px',
                background: jsonError ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                color: jsonError ? 'var(--danger)' : 'var(--success)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
              title={jsonError || 'Valid JSON'}
            >
              {jsonError ? (
                <>
                  <AlertCircle size={11} /> Invalid JSON
                </>
              ) : (
                'Valid JSON'
              )}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {language === 'json' && !readOnly && (
            <>
              <button
                type="button"
                onClick={handleFormat}
                className="btn btn-secondary btn-sm"
                style={{ padding: '3px 8px', fontSize: '10.5px' }}
                title="Beautify JSON"
              >
                <Braces size={12} /> Beautify
              </button>
              <button
                type="button"
                onClick={handleMinify}
                className="btn btn-secondary btn-sm"
                style={{ padding: '3px 8px', fontSize: '10.5px' }}
                title="Minify JSON"
              >
                <Minimize2 size={12} /> Minify
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="btn btn-secondary btn-sm"
            style={{ padding: '3px 8px', fontSize: '10.5px' }}
          >
            {copied ? <Check size={12} color="var(--success)" /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {/* Editor Body with Line Numbers */}
      <div
        style={{
          display: 'flex',
          position: 'relative',
          maxHeight,
          minHeight,
          overflow: 'auto',
        }}
      >
        <div
          aria-hidden="true"
          className="font-mono"
          style={{
            padding: '10px 8px 10px 10px',
            background: 'var(--code-bg)',
            borderRight: '1px solid var(--border-color)',
            color: 'var(--text-dim)',
            fontSize: '11.5px',
            lineHeight: '1.6',
            textAlign: 'right',
            userSelect: 'none',
            minWidth: '38px',
          }}
        >
          {Array.from({ length: linesCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>
        <textarea
          value={value}
          onChange={(e) => onChange && onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          readOnly={readOnly}
          placeholder={placeholder}
          spellCheck={false}
          className="font-mono"
          style={{
            flex: 1,
            width: '100%',
            minHeight,
            padding: '10px 12px',
            background: 'transparent',
            color: 'var(--text-secondary)',
            border: 'none',
            outline: 'none',
            resize: 'vertical',
            fontSize: '12px',
            lineHeight: '1.6',
            whiteSpace: 'pre',
          }}
        />
      </div>

      {/* Detected {{variable}} badges */}
      {varRefs.length > 0 && (
        <div
          style={{
            padding: '6px 12px',
            background: 'var(--code-bg)',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: '10px', color: 'var(--text-dim)', fontWeight: 600 }}>Variables:</span>
          {varRefs.map((v) => (
            <span
              key={v.key}
              title={v.resolved ? `Resolved: ${v.value}` : 'Unresolved in active environment'}
              style={{
                fontSize: '10px',
                padding: '1px 6px',
                borderRadius: '4px',
                fontFamily: 'monospace',
                background: v.resolved ? 'rgba(99, 102, 241, 0.16)' : 'rgba(245, 158, 11, 0.16)',
                color: v.resolved ? 'var(--accent)' : 'var(--warning)',
                border: `1px solid ${
                  v.resolved ? 'rgba(99, 102, 241, 0.35)' : 'rgba(245, 158, 11, 0.35)'
                }`,
              }}
            >
              {`{{${v.key}}}`} {v.resolved ? '✓' : '⚠'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

