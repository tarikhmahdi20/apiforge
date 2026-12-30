'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

const LINE = 19;
const MAX_LINE = 5000;
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

function highlight(line: string, json: boolean, query: string): React.ReactNode {
  if (query) {
    const parts: React.ReactNode[] = [];
    const lower = line.toLowerCase();
    let at = 0;
    for (let i = lower.indexOf(query); i >= 0; i = lower.indexOf(query, at)) {
      parts.push(line.slice(at, i), <mark key={i}>{line.slice(i, i + query.length)}</mark>);
      at = i + query.length;
    }
    if (parts.length) return [...parts, line.slice(at)];
  }
  if (!json) return line;
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of line.matchAll(TOKEN)) {
    out.push(line.slice(at, m.index));
    const cls = m[1] ? (m[2] ? 'tok-key' : 'tok-str') : m[3] ? 'tok-num' : 'tok-lit';
    out.push(<span key={m.index} className={cls}>{m[1] ?? m[0]}</span>, m[2] ?? '');
    at = m.index + m[0].length;
  }
  return [...out, line.slice(at)];
}

/** Read-only text with search. Only visible lines are rendered, so very large bodies stay fast. */
export default function CodeView({ text, json = false, height = 460 }: { text: string; json?: boolean; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [search, setSearch] = useState('');
  const [current, setCurrent] = useState(0);
  const lines = useMemo(() => text.split('\n').flatMap((l) => (l.length <= MAX_LINE ? [l] : l.match(new RegExp(`.{1,${MAX_LINE}}`, 'gs'))!)), [text]);
  const query = search.trim().toLowerCase();
  const matches = useMemo(() => (query ? lines.flatMap((l, i) => (l.toLowerCase().includes(query) ? [i] : [])) : []), [lines, query]);

  const goTo = (n: number) => {
    if (!matches.length) return;
    const next = (n + matches.length) % matches.length;
    setCurrent(next);
    ref.current?.scrollTo({ top: Math.max(0, matches[next] * LINE - height / 2) });
  };
  useEffect(() => {
    setCurrent(0);
    if (matches.length) ref.current?.scrollTo({ top: Math.max(0, matches[0] * LINE - height / 2) });
  }, [matches, height]);

  const viewHeight = Math.min(height, lines.length * LINE + 24);
  const first = Math.max(0, Math.floor(scrollTop / LINE) - 15);
  const last = Math.min(lines.length, first + Math.ceil(height / LINE) + 30);

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
        <input
          className="form-input" type="search" placeholder="Search in response" aria-label="Search in response" style={{ maxWidth: 240 }}
          value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && goTo(current + (e.shiftKey ? -1 : 1))}
        />
        {query && (
          <>
            <span className="hint" aria-live="polite">{matches.length ? `${current + 1} of ${matches.length} lines` : 'No matches'}</span>
            <button type="button" className="icon-btn" aria-label="Previous match" onClick={() => goTo(current - 1)}><ChevronUp size={14} /></button>
            <button type="button" className="icon-btn" aria-label="Next match" onClick={() => goTo(current + 1)}><ChevronDown size={14} /></button>
          </>
        )}
      </div>
      <div ref={ref} className="code-view font-mono" style={{ height: viewHeight }} tabIndex={0} role="region" aria-label="Response text" onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div style={{ height: lines.length * LINE + 16, position: 'relative' }}>
          <div style={{ position: 'absolute', top: first * LINE + 8, whiteSpace: 'pre', paddingRight: 16 }}>
            {lines.slice(first, last).map((line, i) => (
              <div key={first + i} style={{ height: LINE, background: matches[current] === first + i && query ? 'rgba(99,102,241,0.16)' : undefined }}>
                <span className="ln" aria-hidden>{first + i + 1}</span>
                {highlight(line, json, query)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
