import http from 'http';
import https from 'https';
import zlib from 'zlib';
import { promisify } from 'util';
import type { TLSSocket } from 'tls';
import { assertUrlAllowed, guardedLookup } from '../security/network-policy';
import { isSecretName } from '../security/redaction';
import type { CookieJar } from './cookie-jar';

/** The single place APIForge opens outbound HTTP connections. Every hop passes the network policy. */
export interface TransportRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  timeoutMs?: number;
  rejectUnauthorized?: boolean;
  followRedirects?: boolean;
  maxRedirects?: number;
  /** Extra header names to drop when a redirect leaves the origin; well-known credential names always are. */
  sensitiveHeaders?: string[];
  maxBytes?: number;
  signal?: AbortSignal;
  agents?: { http: http.Agent; https: https.Agent };
  /** Sends and collects cookies on every hop, including redirects. */
  jar?: CookieJar;
}

export interface Timings {
  dns: number;
  tcp: number;
  tls: number;
  ttfb: number;
  download: number;
  total: number;
}

export interface TransportResponse {
  url: string;
  status: number;
  statusText: string;
  httpVersion: string;
  remoteAddress: string;
  headers: Record<string, string>;
  setCookies: string[];
  body: Buffer;
  timings: Timings;
  redirects: Array<{ status: number; from: string; to: string }>;
  /** Cookie header of the last hop, when a jar supplied one. */
  sentCookie?: string;
}

const MAX_BYTES = 25 * 1024 * 1024;
const gunzip = promisify(zlib.gunzip);
const brotli = promisify(zlib.brotliDecompress);
const inflate = promisify(zlib.inflate);
const inflateRaw = promisify(zlib.inflateRaw);

async function decode(body: Buffer, encoding: string, maxOutputLength: number): Promise<Buffer> {
  if (body.length === 0) return body;
  switch (encoding.trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return gunzip(body, { maxOutputLength });
    case 'br':
      return brotli(body, { maxOutputLength });
    case 'deflate':
      return inflate(body, { maxOutputLength }).catch(() => inflateRaw(body, { maxOutputLength }));
    default:
      return body;
  }
}

const coded = (message: string, code: string) => Object.assign(new Error(message), { code });

export const hasHeader = (headers: Record<string, string>, name: string) =>
  Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());

/** Case-insensitive set: replaces any differently-cased duplicate. */
export function setHeader(headers: Record<string, string>, name: string, value: string) {
  removeHeader(headers, name);
  headers[name] = value;
}
export function removeHeader(headers: Record<string, string>, name: string) {
  for (const k of Object.keys(headers)) if (k.toLowerCase() === name.toLowerCase()) delete headers[k];
}

type Hop = Omit<TransportResponse, 'redirects'>;

function singleHop(req: TransportRequest, headers: Record<string, string>, deadline: number): Promise<Hop> {
  const url = assertUrlAllowed(req.url);
  const secure = url.protocol === 'https:';
  const maxBytes = req.maxBytes ?? MAX_BYTES;
  const payload = req.body === undefined ? undefined : Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body, 'utf8');
  if (payload && !hasHeader(headers, 'content-length') && !hasHeader(headers, 'transfer-encoding')) {
    headers['Content-Length'] = String(payload.length);
  }

  return new Promise<Hop>((resolve, reject) => {
    const start = performance.now();
    const mark = { dns: 0, tcp: 0, tls: 0, ttfb: 0 };
    const budget = deadline - Date.now();
    if (budget <= 0) return reject(coded('Request timed out', 'ETIMEDOUT'));

    const clientReq = (secure ? https : http).request(url, {
      method: req.method,
      headers,
      lookup: guardedLookup,
      signal: req.signal,
      agent: req.agents ? (secure ? req.agents.https : req.agents.http) : false,
      ...(secure ? { rejectUnauthorized: req.rejectUnauthorized !== false } : {}),
    });
    const timer = setTimeout(
      () => clientReq.destroy(coded(`Request timed out after ${req.timeoutMs ?? 30000}ms`, 'ETIMEDOUT')),
      budget
    );
    const fail = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };

    clientReq.on('error', fail);
    clientReq.on('socket', (socket) => {
      if (!socket.connecting) return; // reused keep-alive connection
      socket.once('lookup', () => (mark.dns = performance.now()));
      socket.once('connect', () => (mark.tcp = performance.now()));
      (socket as TLSSocket).once('secureConnect', () => (mark.tls = performance.now()));
    });
    clientReq.on('response', (res) => {
      mark.ttfb = performance.now();
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          clientReq.destroy(coded(`Response exceeds the ${Math.round(maxBytes / 1048576)} MB limit`, 'RESPONSE_TOO_LARGE'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', fail);
      res.on('aborted', () => fail(coded('Connection closed before the response completed', 'ECONNRESET')));
      res.on('end', async () => {
        clearTimeout(timer);
        const end = performance.now();
        const flat: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) flat[k] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
        try {
          let body: Buffer = Buffer.concat(chunks);
          const encodings = (flat['content-encoding'] || '').split(',').filter(Boolean).reverse();
          for (const enc of encodings) body = await decode(body, enc, maxBytes);
          const dnsEnd = mark.dns || start;
          const tcpEnd = mark.tcp || dnsEnd;
          const tlsEnd = mark.tls || tcpEnd;
          const ms = (n: number) => Math.max(0, Math.round(n * 100) / 100);
          resolve({
            url: url.toString(),
            status: res.statusCode || 0,
            statusText: res.statusMessage || '',
            httpVersion: res.httpVersion,
            remoteAddress: res.socket?.remoteAddress || '',
            headers: flat,
            setCookies: res.headers['set-cookie'] || [],
            body,
            timings: {
              dns: ms(dnsEnd - start),
              tcp: ms(tcpEnd - dnsEnd),
              tls: ms(tlsEnd - tcpEnd),
              ttfb: ms(mark.ttfb - tlsEnd),
              download: ms(end - mark.ttfb),
              total: ms(end - start),
            },
          });
        } catch (err) {
          reject(err);
        }
      });
    });
    clientReq.end(payload);
  });
}

export async function sendHttp(input: TransportRequest): Promise<TransportResponse> {
  const deadline = Date.now() + (input.timeoutMs ?? 30000);
  const headers = { ...(input.headers || {}) };
  if (!hasHeader(headers, 'accept-encoding')) headers['Accept-Encoding'] = 'gzip, deflate, br';
  if (!hasHeader(headers, 'accept')) headers['Accept'] = '*/*';

  let current: TransportRequest = { ...input };
  const redirects: TransportResponse['redirects'] = [];
  const maxRedirects = input.maxRedirects ?? 10;

  for (;;) {
    const hopHeaders = { ...headers };
    const typed = Object.entries(headers).find(([k]) => k.toLowerCase() === 'cookie')?.[1];
    const sentCookie = input.jar?.header(current.url, typed);
    if (sentCookie) setHeader(hopHeaders, 'Cookie', sentCookie);
    const hop = await singleHop(current, hopHeaders, deadline);
    input.jar?.store(current.url, hop.setCookies);
    const location = hop.headers['location'];
    if (input.followRedirects === false || ![301, 302, 303, 307, 308].includes(hop.status) || !location) {
      return { ...hop, redirects, sentCookie };
    }
    if (redirects.length >= maxRedirects) throw coded(`Stopped after ${maxRedirects} redirects`, 'TOO_MANY_REDIRECTS');

    const from = new URL(current.url);
    const next = new URL(location, from);
    redirects.push({ status: hop.status, from: from.toString(), to: next.toString() });

    let { method, body } = current;
    const upper = method.toUpperCase();
    if ((hop.status === 303 && upper !== 'HEAD') || ([301, 302].includes(hop.status) && upper === 'POST')) {
      method = 'GET';
      body = undefined;
      ['content-type', 'transfer-encoding'].forEach((h) => removeHeader(headers, h));
    }
    removeHeader(headers, 'content-length');
    removeHeader(headers, 'host');
    if (from.origin !== next.origin) {
      const extra = (input.sensitiveHeaders ?? []).map((h) => h.toLowerCase());
      Object.keys(headers).filter((h) => isSecretName(h) || extra.includes(h.toLowerCase())).forEach((h) => removeHeader(headers, h));
    }
    current = { ...current, url: next.toString(), method, body };
  }
}
