import crypto from 'crypto';
import http from 'http';
import https from 'https';
import WebSocket from 'ws';
import { assertUrlAllowed, guardedLookup } from './security/network-policy';
import { RunError } from './run-service';

/**
 * Relays WebSocket and server-sent-event streams, so realtime targets pass the same network policy
 * as HTTP and can receive custom headers, which browsers do not allow.
 */
export interface RealtimeOptions {
  protocol: 'websocket' | 'sse';
  url: string;
  headers: Record<string, string>;
  subprotocols?: string[];
  rejectUnauthorized: boolean;
}
type Emit = (event: string, payload: any) => void;

const MAX_SESSIONS = 20;
const MAX_MESSAGE = 1024 * 1024;
const globalState = globalThis as unknown as { apiforgeSockets?: Map<string, WebSocket> };
const sockets = (globalState.apiforgeSockets ??= new Map());

export function sendToSession(id: string, message: { data: string; binary?: boolean }) {
  const socket = sockets.get(id);
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new RunError('The connection is closed', 410);
  socket.send(message.binary ? Buffer.from(message.data, 'base64') : message.data);
}

export function openRealtime(options: RealtimeOptions, emit: Emit, signal: AbortSignal): Promise<void> {
  return options.protocol === 'sse' ? openSse(options, emit, signal) : openWebSocket(options, emit, signal);
}

function openWebSocket(options: RealtimeOptions, emit: Emit, signal: AbortSignal): Promise<void> {
  const url = assertUrlAllowed(options.url, ['ws:', 'wss:']);
  if (sockets.size >= MAX_SESSIONS) throw new RunError('Too many open realtime connections', 429);
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    // Redirects are not followed: ws would connect without re-checking the policy.
    const socket = new WebSocket(url, options.subprotocols ?? [], { headers: options.headers, lookup: guardedLookup, rejectUnauthorized: options.rejectUnauthorized, handshakeTimeout: 15_000, maxPayload: MAX_MESSAGE, followRedirects: false } as WebSocket.ClientOptions);
    sockets.set(id, socket);
    // terminate() on a connecting socket emits an error, so listeners stay attached.
    const stop = () => (socket.readyState === WebSocket.OPEN ? socket.close(1000) : socket.terminate());
    signal.addEventListener('abort', stop);
    socket.on('open', () => emit('open', { id, subprotocol: socket.protocol }));
    socket.on('message', (data, isBinary) => {
      const buffer = Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      emit('message', { data: buffer.toString(isBinary ? 'base64' : 'utf8'), binary: isBinary, size: buffer.length });
    });
    socket.on('error', (err) => emit('failure', { error: err.message }));
    socket.on('close', (code, reason) => {
      sockets.delete(id);
      signal.removeEventListener('abort', stop);
      emit('close', { code, reason: reason.toString() });
      resolve();
    });
    if (signal.aborted) stop();
  });
}

/** Incremental parser for the text/event-stream format. */
export function createSseParser(onEvent: (event: { event: string; data: string; id: string }) => void) {
  let buffer = '';
  let event = '';
  let data: string[] = [];
  let id = '';
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > MAX_MESSAGE) throw new Error('Event exceeds the 1 MB limit');
    // A trailing \r may be the first half of \r\n, so wait for the next chunk.
    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
    buffer = lines.pop()!;
    for (const line of lines) {
      if (line === '') {
        if (data.length) onEvent({ event: event || 'message', data: data.join('\n'), id });
        event = '';
        data = [];
        continue;
      }
      const colon = line.indexOf(':');
      if (colon === 0) continue; // comment
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') data.push(value);
      else if (field === 'event') event = value;
      else if (field === 'id') id = value;
    }
  };
}

function openSse(options: RealtimeOptions, emit: Emit, signal: AbortSignal): Promise<void> {
  const url = assertUrlAllowed(options.url);
  return new Promise((resolve) => {
    const secure = url.protocol === 'https:';
    const finish = (error?: string) => {
      if (error && !signal.aborted) emit('failure', { error });
      emit('close', { code: null, reason: '' });
      resolve();
    };
    const req = (secure ? https : http).request(url, {
      headers: { Accept: 'text/event-stream', 'Cache-Control': 'no-cache', ...options.headers },
      lookup: guardedLookup,
      agent: false,
      signal,
      ...(secure ? { rejectUnauthorized: options.rejectUnauthorized } : {}),
    });
    const connectTimer = setTimeout(() => req.destroy(new Error('Connection timed out')), 15_000);
    let settled = false;
    const once = (error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      finish(error);
    };
    req.on('error', (err) => once(err.message));
    req.on('response', (res) => {
      clearTimeout(connectTimer);
      const type = res.headers['content-type'] || '';
      if (res.statusCode !== 200 || !/text\/event-stream/i.test(type)) {
        req.destroy();
        return once(`Expected an event stream, but the server answered ${res.statusCode} with content type "${type || 'none'}"`);
      }
      emit('open', { id: null });
      const parse = createSseParser((e) => emit('message', { ...e, binary: false, size: Buffer.byteLength(e.data) }));
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        try {
          parse(chunk);
        } catch (err: any) {
          req.destroy(err);
        }
      });
      res.on('error', (err) => once(err.message));
      res.on('end', () => once());
      res.on('close', () => once());
    });
    req.end();
  });
}
