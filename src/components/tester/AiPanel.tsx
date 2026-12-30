'use client';

import React, { useEffect, useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/store/useAppStore';
import CodeEditor from '@/components/CodeEditor';
import type { RequestTab } from './model';

const ACTIONS = [
  ['explain', 'Explain response'], ['debug', 'Find the problem'], ['tests', 'Write tests'], ['edgecases', 'Suggest edge cases'],
  ['security', 'Security review'], ['docs', 'Write docs'], ['mock', 'Create mock data'], ['request', 'Build a request'], ['chat', 'Ask a question'],
] as const;
const NEEDS_PROMPT = ['request', 'chat'];

export default function AiPanel({ tab, response, onApply }: { tab: RequestTab; response: any; onApply: (patch: Partial<RequestTab>, message: string) => void }) {
  const [status, setStatus] = useState<{ configured: boolean; provider: string; model: string } | null>(null);
  const [action, setAction] = useState<string>(response ? 'explain' : 'request');
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const environmentId = useAppStore((s) => s.activeEnvironmentId);

  useEffect(() => {
    api('/api/ai').then(setStatus).catch(() => setStatus(null));
  }, []);

  if (status && !status.configured) {
    return (
      <div className="notice">
        <strong>The AI assistant is not set up.</strong> Add <code>APIFORGE_AI_PROVIDER</code> and <code>APIFORGE_AI_API_KEY</code> to the server&apos;s <code>.env</code> file and restart. Anthropic and any OpenAI-compatible service, including local models, are supported.
      </div>
    );
  }
  const run = async () => {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const context = action === 'request' || (action === 'chat' && !response) ? undefined : {
        request: { method: tab.method, url: tab.url, headers: tab.headers, queryParams: tab.queryParams, bodyType: tab.bodyType, body: ['form-data', 'binary'].includes(tab.bodyType) ? '(file or form body)' : tab.body },
        response: response && { statusCode: response.statusCode, responseTime: response.responseTime, headers: response.headers, body: response.body, error: response.error, assertions: response.assertions },
      };
      setResult({ action, ...(await api('/api/ai', { action, prompt, context, environmentId })) });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="field">Task
          <select className="form-select" value={action} onChange={(e) => setAction(e.target.value)}>
            {ACTIONS.map(([id, label]) => <option key={id} value={id} disabled={!response && !NEEDS_PROMPT.includes(id)}>{label}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-primary" disabled={busy || (NEEDS_PROMPT.includes(action) && !prompt.trim())} onClick={run}>
          {busy ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />} {busy ? 'Working' : 'Run'}
        </button>
      </div>
      <label className="field">{NEEDS_PROMPT.includes(action) ? 'What do you need?' : 'Extra instructions (optional)'}
        <textarea className="form-input" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={action === 'request' ? 'Create a user with name and email, using bearer authentication' : ''} />
      </label>
      <p className="hint">Sends this request and response to {status ? `${status.provider} (${status.model})` : 'the AI provider'}. Known credentials are masked first, but other personal data in the response is not.</p>
      {error && <p className="notice error" role="alert">{error}</p>}
      {result?.text && <div className="notice" style={{ borderLeftColor: 'var(--primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{result.text}</div>}
      {result?.script && (
        <>
          <CodeEditor value={result.script} readOnly language="javascript" label="Test script" />
          <p className="hint">Tried on this response: {result.check.filter((c: any) => c.passed).length} of {result.check.length} passed.{result.check.filter((c: any) => !c.passed).map((c: any) => ` Failed: ${c.name}.`)} {result.notes}</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply({ postScript: [tab.postScript.trim(), result.script].filter(Boolean).join('\n\n') }, 'Script added to Tests')}>Add to Tests</button>
        </>
      )}
      {result?.action === 'mock' && <><CodeEditor value={result.body} readOnly language="json" label="Mock data" /><p className="hint">{result.notes}</p></>}
      {result?.action === 'request' && result.url && (
        <>
          <CodeEditor value={`${result.method} ${result.url}\n${result.headers.map((h: any) => `${h.key}: ${h.value}`).join('\n')}${result.body ? `\n\n${result.body}` : ''}`} readOnly language="text" label={result.name} />
          <p className="hint">{result.notes}</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply({ name: result.name, method: result.method, url: result.url, headers: result.headers.map((h: any) => ({ ...h, enabled: true })), queryParams: result.queryParams.map((h: any) => ({ ...h, enabled: true })), bodyType: result.bodyType, body: result.body }, 'Request filled in. Check it before sending.')}>Use this request</button>
        </>
      )}
    </div>
  );
}
