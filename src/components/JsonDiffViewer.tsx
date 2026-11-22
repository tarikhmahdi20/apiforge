'use client';

import React, { useMemo, useState } from 'react';
import { computeLineDiff, LineDiffRow } from '@/lib/diff-engine';
import { Columns, AlignJustify, Eye, EyeOff } from 'lucide-react';

interface JsonDiffViewerProps {
  baseline: any;
  target: any;
  baselineTitle?: string;
  targetTitle?: string;
  maxHeight?: string;
}

export default function JsonDiffViewer({
  baseline,
  target,
  baselineTitle = 'Baseline Payload',
  targetTitle = 'Target Payload',
  maxHeight = '460px',
}: JsonDiffViewerProps) {
  const [viewMode, setViewMode] = useState<'split' | 'unified'>('split');
  const [onlyChanges, setOnlyChanges] = useState(false);

  const rows: LineDiffRow[] = useMemo(() => {
    return computeLineDiff(baseline, target);
  }, [baseline, target]);

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    let modified = 0;
    rows.forEach((r) => {
      if (r.type === 'added') added++;
      else if (r.type === 'removed') removed++;
      else if (r.type === 'modified') modified++;
    });
    return { added, removed, modified, identical: added === 0 && removed === 0 && modified === 0 };
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (!onlyChanges) return rows;
    return rows.filter((r) => r.type !== 'equal');
  }, [rows, onlyChanges]);

  return (
    <div
      style={{
        border: '1px solid #334155',
        borderRadius: '12px',
        overflow: 'hidden',
        background: '#090d16',
      }}
    >
      {/* Header Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 14px',
          background: '#0f172a',
          borderBottom: '1px solid #1e293b',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {stats.identical ? (
            <span className="badge badge-passed">100% Identical Payloads</span>
          ) : (
            <>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#34d399',
                  background: 'rgba(16, 185, 129, 0.14)',
                  padding: '2px 8px',
                  borderRadius: '6px',
                }}
              >
                +{stats.added} Added
              </span>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#f87171',
                  background: 'rgba(239, 68, 68, 0.14)',
                  padding: '2px 8px',
                  borderRadius: '6px',
                }}
              >
                -{stats.removed} Removed
              </span>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#fbbf24',
                  background: 'rgba(245, 158, 11, 0.14)',
                  padding: '2px 8px',
                  borderRadius: '6px',
                }}
              >
                ~{stats.modified} Modified
              </span>
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            type="button"
            onClick={() => setOnlyChanges(!onlyChanges)}
            className="btn btn-secondary btn-sm"
            style={{
              background: onlyChanges ? 'rgba(99, 102, 241, 0.25)' : undefined,
              borderColor: onlyChanges ? '#6366f1' : undefined,
            }}
          >
            {onlyChanges ? <Eye size={13} /> : <EyeOff size={13} />}
            {onlyChanges ? 'Show All Lines' : 'Changes Only'}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('split')}
            className="btn btn-secondary btn-sm"
            style={{
              background: viewMode === 'split' ? 'rgba(99, 102, 241, 0.25)' : undefined,
              borderColor: viewMode === 'split' ? '#6366f1' : undefined,
            }}
          >
            <Columns size={13} /> Side-by-Side
          </button>
          <button
            type="button"
            onClick={() => setViewMode('unified')}
            className="btn btn-secondary btn-sm"
            style={{
              background: viewMode === 'unified' ? 'rgba(99, 102, 241, 0.25)' : undefined,
              borderColor: viewMode === 'unified' ? '#6366f1' : undefined,
            }}
          >
            <AlignJustify size={13} /> Unified
          </button>
        </div>
      </div>

      {/* Column Subheaders for Split Mode */}
      {viewMode === 'split' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            background: '#111827',
            borderBottom: '1px solid #1e293b',
            fontSize: '11px',
            fontWeight: 700,
            color: '#94a3b8',
          }}
        >
          <div style={{ padding: '6px 12px', borderRight: '1px solid #1e293b' }}>
            🏛️ {baselineTitle}
          </div>
          <div style={{ padding: '6px 12px', color: '#38bdf8' }}>🚀 {targetTitle}</div>
        </div>
      )}

      {/* Diff Rows */}
      <div className="font-mono" style={{ maxHeight, overflow: 'auto', fontSize: '11.5px' }}>
        {filteredRows.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
            No differences to display.
          </div>
        ) : viewMode === 'split' ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <tbody>
              {filteredRows.map((row, idx) => {
                const leftBg =
                  row.type === 'removed'
                    ? 'rgba(239, 68, 68, 0.16)'
                    : row.type === 'modified'
                    ? 'rgba(245, 158, 11, 0.14)'
                    : 'transparent';
                const rightBg =
                  row.type === 'added'
                    ? 'rgba(16, 185, 129, 0.16)'
                    : row.type === 'modified'
                    ? 'rgba(56, 189, 248, 0.14)'
                    : 'transparent';

                return (
                  <tr key={idx}>
                    <td
                      style={{
                        width: '36px',
                        padding: '2px 6px',
                        textAlign: 'right',
                        color: '#475569',
                        background: '#0b1120',
                        borderRight: '1px solid #1e293b',
                        userSelect: 'none',
                      }}
                    >
                      {row.lineNumberLeft ?? ''}
                    </td>
                    <td
                      style={{
                        width: 'calc(50% - 36px)',
                        padding: '2px 10px',
                        background: leftBg,
                        color: row.type === 'removed' ? '#fca5a5' : '#e2e8f0',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                        borderRight: '1px solid #1e293b',
                      }}
                    >
                      {row.leftText}
                    </td>
                    <td
                      style={{
                        width: '36px',
                        padding: '2px 6px',
                        textAlign: 'right',
                        color: '#475569',
                        background: '#0b1120',
                        borderRight: '1px solid #1e293b',
                        userSelect: 'none',
                      }}
                    >
                      {row.lineNumberRight ?? ''}
                    </td>
                    <td
                      style={{
                        width: 'calc(50% - 36px)',
                        padding: '2px 10px',
                        background: rightBg,
                        color: row.type === 'added' ? '#6ee7b7' : '#e2e8f0',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                      }}
                    >
                      {row.rightText}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div>
            {filteredRows.map((row, idx) => {
              if (row.type === 'equal') {
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      padding: '2px 10px',
                      color: '#cbd5e1',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-all',
                    }}
                  >
                    <span style={{ width: '48px', color: '#475569', flexShrink: 0 }}>
                      {row.lineNumberLeft}
                    </span>
                    <span>  {row.leftText}</span>
                  </div>
                );
              }
              return (
                <React.Fragment key={idx}>
                  {(row.type === 'removed' || row.type === 'modified') && (
                    <div
                      style={{
                        display: 'flex',
                        padding: '2px 10px',
                        background: 'rgba(239, 68, 68, 0.16)',
                        color: '#fca5a5',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                      }}
                    >
                      <span style={{ width: '48px', color: '#f87171', flexShrink: 0 }}>
                        -{row.lineNumberLeft}
                      </span>
                      <span>- {row.leftText}</span>
                    </div>
                  )}
                  {(row.type === 'added' || row.type === 'modified') && (
                    <div
                      style={{
                        display: 'flex',
                        padding: '2px 10px',
                        background: 'rgba(16, 185, 129, 0.16)',
                        color: '#6ee7b7',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                      }}
                    >
                      <span style={{ width: '48px', color: '#34d399', flexShrink: 0 }}>
                        +{row.lineNumberRight}
                      </span>
                      <span>+ {row.rightText}</span>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

