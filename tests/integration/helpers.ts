import { inject } from 'vitest';

export const app = inject('appUrl');
export const target = inject('targetUrl');

export async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(app + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

/** Each test file works in its own workspace so files can run in parallel. */
export const newWorkspace = async (name: string) => (await call('POST', '/api/workspaces', { name })).json.id as string;

export async function sse(path: string, body: unknown) {
  const res = await call('POST', path, body);
  const events = res.text.split('\n\n').filter(Boolean).map((block) => {
    const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
    const data = /^data: (.*)$/m.exec(block)?.[1] ?? 'null';
    return { event, data: JSON.parse(data) };
  });
  return { status: res.status, events, json: res.json };
}
