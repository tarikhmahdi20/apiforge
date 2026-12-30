'use client';

import React, { useState, useMemo } from 'react';
import {
  Binary,
  ArrowRight,
  ArrowLeft,
  Copy,
  Check,
  Sparkles,
  Trash2,
  Minimize2,
  Maximize2,
  AlertCircle,
  KeyRound,
  Link2,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import CodeEditor from '@/components/CodeEditor';
import { useToast } from '@/components/ToastProvider';

function utf8ToBase64(str: string, urlSafe: boolean): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  let encoded = btoa(binary);
  if (urlSafe) {
    encoded = encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return encoded;
}

function base64ToUtf8(b64: string): string {
  let clean = b64.trim().replace(/^Bearer\s+/i, '');
  if (clean.includes('-') || clean.includes('_')) {
    clean = clean.replace(/-/g, '+').replace(/_/g, '/');
  }
  while (clean.length % 4 !== 0) {
    clean += '=';
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

const SAMPLE_CONTEXT_JSON = JSON.stringify(
  {
    authenticated: true,
    tenantId: 'org_enterprise_01',
    userId: 'usr_90421',
    roles: ['api_developer', 'qa_lead'],
    region: 'us-east-1',
    authMethod: 'oauth2',
  },
  null,
  2
);

const SAMPLE_JWT = (() => {
  const header = utf8ToBase64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), true);
  const nowSec = 1793456000; // Future epoch so sample displays valid structure
  const payload = utf8ToBase64(
    JSON.stringify({
      sub: 'usr_90421',
      name: 'Alex Morgan',
      iss: 'https://auth.apiforge.local',
      aud: 'apiforge-gateway',
      scope: 'collections:read collections:write runner:execute',
      iat: nowSec - 3600,
      exp: nowSec + 86400,
    }),
    true
  );
  return `${header}.${payload}.dummysignature_hmac_sha256_verification_preview`;
})();

export default function JsonEncoderPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'base64' | 'jwt' | 'url'>('base64');

  // ==========================================
  // TAB 1: JSON <-> BASE64 STATE
  // ==========================================
  const [jsonText, setJsonText] = useState<string>(SAMPLE_CONTEXT_JSON);
  const [base64Text, setBase64Text] = useState<string>(() =>
    utf8ToBase64(JSON.stringify(JSON.parse(SAMPLE_CONTEXT_JSON)), false)
  );
  const [headerName, setHeaderName] = useState('X-Context-Token');
  const [minifyBeforeEncode, setMinifyBeforeEncode] = useState(true);
  const [urlSafe, setUrlSafe] = useState(false);
  const [autoConvert, setAutoConvert] = useState(true);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [base64Error, setBase64Error] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // ==========================================
  // TAB 2: JWT INSPECTOR STATE
  // ==========================================
  const [jwtToken, setJwtToken] = useState<string>(SAMPLE_JWT);

  // ==========================================
  // TAB 3: URL & QUERY CODEC STATE
  // ==========================================
  const [rawUrlInput, setRawUrlInput] = useState(
    'https://api.example.com/v1/orders?status=completed&filter={"tier":"enterprise"}&limit=25'
  );
  const [encodedUrlOutput, setEncodedUrlOutput] = useState(() =>
    encodeURIComponent(
      'https://api.example.com/v1/orders?status=completed&filter={"tier":"enterprise"}&limit=25'
    )
  );

  const handleCopy = (text: string, field: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    toast.info('Copied to clipboard');
    setTimeout(() => setCopiedField(null), 1800);
  };

  const encodeJsonToBase64 = (
    rawJson: string = jsonText,
    minifyOpt: boolean = minifyBeforeEncode,
    urlSafeOpt: boolean = urlSafe
  ) => {
    try {
      setJsonError(null);
      let payload = rawJson.trim();
      const parsed = JSON.parse(payload);
      if (minifyOpt) {
        payload = JSON.stringify(parsed);
      }
      const encoded = utf8ToBase64(payload, urlSafeOpt);
      setBase64Text(encoded);
      setBase64Error(null);
    } catch (err: any) {
      setJsonError(err.message || 'Invalid JSON syntax');
    }
  };

  const decodeBase64ToJson = (rawBase64: string = base64Text) => {
    try {
      setBase64Error(null);
      if (!rawBase64.trim()) {
        setJsonText('');
        return;
      }
      const decodedStr = base64ToUtf8(rawBase64);
      try {
        const parsed = JSON.parse(decodedStr);
        setJsonText(JSON.stringify(parsed, null, 2));
        setJsonError(null);
      } catch {
        setJsonText(decodedStr);
        setJsonError('Decoded payload is plain text (not JSON)');
      }
    } catch (err: any) {
      setBase64Error('Invalid Base64 string: ' + (err.message || 'cannot decode'));
    }
  };

  const loadPreset = (preset: 'gateway' | 'oauth' | 'basic' | 'webhook') => {
    const presets: Record<string, any> = {
      gateway: {
        authenticated: true,
        tenantId: 'org_enterprise_01',
        userId: 'usr_90421',
        roles: ['api_developer', 'qa_lead'],
        region: 'us-east-1',
      },
      oauth: {
        client_id: 'svc_checkout_api',
        grant_type: 'client_credentials',
        scope: 'orders:read payments:write',
        audience: 'https://api.example.com',
      },
      basic: {
        username: 'service_account',
        apiKey: 'ak_live_98a7bc65d4e3f210',
        environment: 'staging',
      },
      webhook: {
        eventId: 'evt_2026_88412',
        eventType: 'payment.succeeded',
        version: '2026-01-01',
        retryCount: 0,
      },
    };
    const formatted = JSON.stringify(presets[preset], null, 2);
    setJsonText(formatted);
    encodeJsonToBase64(formatted, minifyBeforeEncode, urlSafe);
  };

  const parsedJsonObj = useMemo(() => {
    try {
      const p = JSON.parse(jsonText);
      return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
    } catch {
      return null;
    }
  }, [jsonText]);

  // Decode JWT Token
  const decodedJwt = useMemo(() => {
    const clean = jwtToken.trim().replace(/^Bearer\s+/i, '');
    if (!clean) return null;
    const parts = clean.split('.');
    if (parts.length < 2) {
      return { error: 'Invalid JWT structure: expected header.payload.signature (3 dot-separated segments).' };
    }
    try {
      const headerObj = JSON.parse(base64ToUtf8(parts[0]));
      const payloadObj = JSON.parse(base64ToUtf8(parts[1]));
      const signature = parts[2] || '';
      const nowSec = Math.floor(Date.now() / 1000);
      const isExpired = typeof payloadObj.exp === 'number' ? payloadObj.exp < nowSec : null;
      return {
        headerObj,
        payloadObj,
        signature,
        isExpired,
        expDate:
          typeof payloadObj.exp === 'number'
            ? new Date(payloadObj.exp * 1000).toISOString()
            : null,
        iatDate:
          typeof payloadObj.iat === 'number'
            ? new Date(payloadObj.iat * 1000).toISOString()
            : null,
      };
    } catch (err: any) {
      return { error: `Failed to decode JWT segments: ${err.message}` };
    }
  }, [jwtToken]);

  // Parse Query Params from rawUrlInput
  const parsedQueryParams = useMemo(() => {
    try {
      const qIdx = rawUrlInput.indexOf('?');
      const queryPart = qIdx > -1 ? rawUrlInput.slice(qIdx + 1) : rawUrlInput;
      if (!queryPart.includes('=')) return [];
      const sp = new URLSearchParams(queryPart);
      const list: Array<{ key: string; value: string }> = [];
      sp.forEach((value, key) => list.push({ key, value }));
      return list;
    } catch {
      return [];
    }
  }, [rawUrlInput]);

  return (
    <div className="space-y-6">
      {/* Header & Mode Tabs */}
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
            <Binary size={24} color="var(--accent)" /> Token, Base64 &amp; JWT Codec Studio
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Encode &amp; decode Base64 JSON headers, inspect JWT token claims &amp; expiration, and parse URL query strings
          </p>
        </div>

        <div
          style={{
            display: 'flex',
            gap: '4px',
            background: 'var(--bg-inset)',
            padding: '4px',
            borderRadius: '10px',
            border: '1px solid var(--border-color)',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('base64')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: activeTab === 'base64' ? 'var(--primary)' : 'transparent',
              color: activeTab === 'base64' ? 'white' : 'var(--text-muted)',
            }}
          >
            <Binary size={14} /> JSON ⇄ Base64
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('jwt')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: activeTab === 'jwt' ? 'var(--primary)' : 'transparent',
              color: activeTab === 'jwt' ? 'white' : 'var(--text-muted)',
            }}
          >
            <KeyRound size={14} /> JWT Inspector
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('url')}
            style={{
              padding: '6px 14px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: activeTab === 'url' ? 'var(--primary)' : 'transparent',
              color: activeTab === 'url' ? 'white' : 'var(--text-muted)',
            }}
          >
            <Link2 size={14} /> URL &amp; Query Codec
          </button>
        </div>
      </div>

      {/* ========================================================= */}
      {/* TAB 1: JSON <-> BASE64 CODEC */}
      {/* ========================================================= */}
      {activeTab === 'base64' && (
        <div className="space-y-4">
          <div
            className="glass-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '12px 16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Sparkles size={14} color="var(--warning)" /> Presets:
              </span>
              <button
                type="button"
                onClick={() => loadPreset('gateway')}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                Gateway Auth Context
              </button>
              <button
                type="button"
                onClick={() => loadPreset('oauth')}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                OAuth2 Client Claims
              </button>
              <button
                type="button"
                onClick={() => loadPreset('basic')}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                Service Account
              </button>
              <button
                type="button"
                onClick={() => loadPreset('webhook')}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                Webhook Metadata
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={minifyBeforeEncode}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setMinifyBeforeEncode(next);
                    encodeJsonToBase64(jsonText, next, urlSafe);
                  }}
                  style={{ accentColor: 'var(--primary)' }}
                />
                Minify before encode
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={urlSafe}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setUrlSafe(next);
                    encodeJsonToBase64(jsonText, minifyBeforeEncode, next);
                  }}
                  style={{ accentColor: 'var(--primary)' }}
                />
                URL-safe (<code>base64url</code>)
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={autoConvert}
                  onChange={(e) => setAutoConvert(e.target.checked)}
                  style={{ accentColor: 'var(--primary)' }}
                />
                Live Sync
              </label>
            </div>
          </div>

          <div className="stack-sm"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 56px 1fr',
              gap: '14px',
              alignItems: 'stretch',
            }}
          >
            {/* Left: JSON */}
            <div className="glass-card flex-col" style={{ padding: '16px', gap: '10px' }}>
              <CodeEditor
                label="Raw / Decoded JSON"
                language="json"
                value={jsonText}
                onChange={(val) => {
                  setJsonText(val);
                  if (autoConvert) encodeJsonToBase64(val, minifyBeforeEncode, urlSafe);
                }}
                minHeight="280px"
              />

              {jsonError && (
                <div
                  style={{
                    fontSize: '11.5px',
                    color: 'var(--danger)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <AlertCircle size={13} /> {jsonError}
                </div>
              )}

              {parsedJsonObj && (
                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '10px' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                    Decoded Key-Value Summary
                  </div>
                  <div
                    style={{
                      maxHeight: '140px',
                      overflowY: 'auto',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                    }}
                  >
                    {Object.entries(parsedJsonObj).map(([k, v], idx) => (
                      <div
                        key={k}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1.1fr 2fr',
                          padding: '5px 10px',
                          fontSize: '11px',
                          borderBottom: '1px solid var(--border-color)',
                          background: idx % 2 === 0 ? 'var(--code-bg)' : 'var(--bg-inset)',
                        }}
                      >
                        <span style={{ fontWeight: 700, color: 'var(--text-muted)' }}>{k}</span>
                        <span className="font-mono" style={{ color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                          {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Center Convert Controls */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '12px',
              }}
            >
              <button
                type="button"
                onClick={() => encodeJsonToBase64()}
                className="btn btn-primary"
                style={{ padding: '10px', borderRadius: '50%' }}
                title="Encode JSON to Base64"
              >
                <ArrowRight size={18} />
              </button>
              <button
                type="button"
                onClick={() => decodeBase64ToJson()}
                className="btn btn-secondary"
                style={{
                  padding: '10px',
                  borderRadius: '50%',
                  borderColor: 'var(--info)',
                  color: 'var(--info)',
                }}
                title="Decode Base64 to JSON"
              >
                <ArrowLeft size={18} />
              </button>
            </div>

            {/* Right: Base64 Output */}
            <div className="glass-card flex-col" style={{ padding: '16px', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)' }}>
                  Base64 Output ({base64Text.length} chars)
                </span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => handleCopy(base64Text, 'b64')}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    {copiedField === 'b64' ? <Check size={12} color="var(--success)" /> : <Copy size={12} />}
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => setBase64Text('')}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px', padding: '3px 8px', color: 'var(--danger)' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              <textarea
                value={base64Text}
                onChange={(e) => {
                  setBase64Text(e.target.value);
                  if (autoConvert) decodeBase64ToJson(e.target.value);
                }}
                rows={12}
                className="form-input font-mono"
                style={{
                  fontSize: '12px',
                  color: 'var(--success)',
                  lineHeight: 1.55,
                  background: 'var(--code-bg)',
                  wordBreak: 'break-all',
                  resize: 'vertical',
                }}
                placeholder="Paste Base64 string here to decode..."
              />

              {base64Error && (
                <div
                  style={{
                    fontSize: '11.5px',
                    color: 'var(--danger)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <AlertCircle size={13} /> {base64Error}
                </div>
              )}

              {/* Custom Header Snippet Helper */}
              <div
                style={{
                  marginTop: 'auto',
                  borderTop: '1px solid var(--border-color)',
                  paddingTop: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Header Name:
                  </span>
                  <input
                    type="text"
                    value={headerName}
                    onChange={(e) => setHeaderName(e.target.value)}
                    className="form-input font-mono"
                    style={{ height: '28px', fontSize: '11.5px', maxWidth: '200px' }}
                  />
                </div>
                <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => handleCopy(`${headerName}: ${base64Text}`, 'hdr')}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px', justifyContent: 'center' }}
                  >
                    <Copy size={12} /> Copy Header Line
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(`--header '${headerName}: ${base64Text}'`, 'curlhdr')}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px', justifyContent: 'center' }}
                  >
                    <Copy size={12} /> Copy cURL <code>--header</code>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 2: JWT TOKEN INSPECTOR */}
      {/* ========================================================= */}
      {activeTab === 'jwt' && (
        <div className="space-y-4">
          <div className="glass-card" style={{ padding: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <label style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-main)' }}>
                Encoded JWT / Bearer Token
              </label>
              <button
                type="button"
                onClick={() => setJwtToken(SAMPLE_JWT)}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '11px' }}
              >
                Load Sample JWT
              </button>
            </div>
            <textarea
              value={jwtToken}
              onChange={(e) => setJwtToken(e.target.value)}
              rows={4}
              placeholder="Paste eyJhbGciOi... or Bearer eyJhbGciOi..."
              className="form-input font-mono"
              style={{ fontSize: '12px', color: 'var(--accent)', wordBreak: 'break-all' }}
            />
          </div>

          {decodedJwt?.error && (
            <div
              className="glass-card"
              style={{
                padding: '14px 18px',
                borderColor: 'rgba(239, 68, 68, 0.45)',
                color: 'var(--danger)',
                fontSize: '12.5px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <AlertCircle size={16} /> {decodedJwt.error}
            </div>
          )}

          {decodedJwt && !decodedJwt.error && (
            <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '16px' }}>
              <div className="glass-card flex-col" style={{ padding: '18px', gap: '14px' }}>
                <CodeEditor
                  label="JWT Header (Algorithm & Type)"
                  language="json"
                  readOnly
                  minHeight="130px"
                  value={JSON.stringify(decodedJwt.headerObj, null, 2)}
                />

                <div
                  style={{
                    background: 'var(--code-bg)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '10px',
                    padding: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Clock size={14} color="var(--accent)" /> Token Lifecycle &amp; Claims
                    </span>
                    {decodedJwt.isExpired !== null && (
                      <span className={`badge ${decodedJwt.isExpired ? 'badge-failed' : 'badge-passed'}`}>
                        {decodedJwt.isExpired ? 'EXPIRED' : 'ACTIVE / UNEXPIRED'}
                      </span>
                    )}
                  </div>

                  {decodedJwt.iatDate && (
                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                      Issued At (<code>iat</code>): <strong style={{ color: 'var(--text-secondary)' }}>{decodedJwt.iatDate}</strong>
                    </div>
                  )}
                  {decodedJwt.expDate && (
                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                      Expires At (<code>exp</code>): <strong style={{ color: 'var(--text-secondary)' }}>{decodedJwt.expDate}</strong>
                    </div>
                  )}
                  <div style={{ fontSize: '11px', color: 'var(--text-dim)', wordBreak: 'break-all' }}>
                    Signature Segment: <code>{decodedJwt.signature || '(unsigned)'}</code>
                  </div>
                </div>
              </div>

              <div className="glass-card" style={{ padding: '18px' }}>
                <CodeEditor
                  label="JWT Claims Payload"
                  language="json"
                  readOnly
                  minHeight="280px"
                  value={JSON.stringify(decodedJwt.payloadObj, null, 2)}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 3: URL & QUERY STRING CODEC */}
      {/* ========================================================= */}
      {activeTab === 'url' && (
        <div className="space-y-4">
          <div className="stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="glass-card flex-col" style={{ padding: '18px', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>Decoded URL / Query String</span>
                <button
                  type="button"
                  onClick={() => setEncodedUrlOutput(encodeURIComponent(rawUrlInput))}
                  className="btn btn-primary btn-sm"
                  style={{ fontSize: '11px' }}
                >
                  <Maximize2 size={12} /> URL Encode →
                </button>
              </div>
              <textarea
                value={rawUrlInput}
                onChange={(e) => {
                  setRawUrlInput(e.target.value);
                  try {
                    setEncodedUrlOutput(encodeURIComponent(e.target.value));
                  } catch {}
                }}
                rows={8}
                className="form-input font-mono"
                style={{ fontSize: '12px', color: 'var(--info)' }}
              />
            </div>

            <div className="glass-card flex-col" style={{ padding: '18px', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>Percent-Encoded Output</span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        setRawUrlInput(decodeURIComponent(encodedUrlOutput));
                      } catch (err: any) {
                        toast.error('Malformed URI sequence', err.message);
                      }
                    }}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px' }}
                  >
                    <Minimize2 size={12} /> ← Decode
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(encodedUrlOutput, 'urlout')}
                    className="btn btn-secondary btn-sm"
                    style={{ fontSize: '11px' }}
                  >
                    <Copy size={12} /> Copy
                  </button>
                </div>
              </div>
              <textarea
                value={encodedUrlOutput}
                onChange={(e) => setEncodedUrlOutput(e.target.value)}
                rows={8}
                className="form-input font-mono"
                style={{ fontSize: '12px', color: 'var(--success)', wordBreak: 'break-all' }}
              />
            </div>
          </div>

          {parsedQueryParams.length > 0 && (
            <div className="glass-card" style={{ padding: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <CheckCircle2 size={15} color="var(--success)" />
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>
                  Parsed Query Parameters ({parsedQueryParams.length})
                </span>
              </div>
              <div className="table-wrapper">
                <table className="custom-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '240px' }}>Parameter Key</th>
                      <th>Decoded Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedQueryParams.map((p, idx) => (
                      <tr key={idx}>
                        <td className="font-mono" style={{ color: 'var(--info)', fontWeight: 700 }}>
                          {p.key}
                        </td>
                        <td className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                          {p.value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
