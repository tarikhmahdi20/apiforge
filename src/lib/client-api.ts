import { useAppStore } from '@/store/useAppStore';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public details: any = {}) {
    super(message);
  }
}

/** JSON request to the APIForge server. Throws ApiError with the server's message. */
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const res = await fetch(path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || `The server answered ${res.status}`, res.status, data?.code, data);
  return data as T;
}

/** Opens a server-sent-event response to a POST and calls `onEvent` until it ends. */
export async function streamApi(path: string, body: unknown, onEvent: (event: string, data: any) => void, signal?: AbortSignal) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error || `The server answered ${res.status}`, res.status, data?.code, data);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const data = /^data: (.*)$/m.exec(block)?.[1];
      onEvent(/^event: (.*)$/m.exec(block)?.[1] ?? 'message', data ? JSON.parse(data) : null);
    }
  }
}

type Confirm = (options: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;

/**
 * Runs `action`, asking the user to confirm when the server requires it (412), then retries with
 * the matching flag. Returns null when the user declines.
 */
export async function withConfirmation<T>(confirm: Confirm, action: (flags: { confirmProduction?: boolean; acknowledgedHosts?: string[] }) => Promise<T>): Promise<T | null> {
  const { prodProtection, requireConfirmation } = useAppStore.getState().settings;
  const flags: { confirmProduction?: boolean; acknowledgedHosts?: string[] } = prodProtection && requireConfirmation ? {} : { confirmProduction: true };
  for (;;) {
    try {
      return await action(flags);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 412) throw err;
      const production = err.code === 'PRODUCTION_CONFIRMATION_REQUIRED';
      const ok = await confirm({
        title: production ? 'Run against production?' : 'Confirm the load-test target',
        message: err.message,
        confirmLabel: production ? 'Run against production' : 'I am authorised, start test',
        danger: true,
      });
      if (!ok) return null;
      if (production) flags.confirmProduction = true;
      else flags.acknowledgedHosts = [...(flags.acknowledgedHosts ?? []), ...(err.details.hosts ?? [])];
    }
  }
}

export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export function download(name: string, content: BlobPart, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}
