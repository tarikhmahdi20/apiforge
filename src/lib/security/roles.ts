import { redact } from './redaction';

export type Role = 'ADMIN' | 'TESTER' | 'VIEWER';
export const ROLES: Role[] = ['ADMIN', 'TESTER', 'VIEWER'];

/** Set by the middleware, which removes any value sent by the client. */
export const USER_HEADER = 'x-apiforge-user';
export const ROLE_HEADER = 'x-apiforge-role';

/** The one place that decides what a role may do. Unknown roles may do nothing. */
export function roleAllows(role: string, method: string, pathname: string, search = ''): boolean {
  if (role === 'ADMIN') return true;
  const read = ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  if (role === 'VIEWER') return read || pathname === '/api/specs/diff';
  if (role !== 'TESTER') return false;
  // Testers do everything except erasing a whole workspace or its history.
  if (pathname.startsWith('/api/system/') || pathname === '/api/workspaces') return read || (pathname === '/api/workspaces' && method === 'POST');
  if (pathname === '/api/history' && method === 'DELETE') return !new URLSearchParams(search).has('clearAll');
  return true;
}

/** Viewers see collections and environments without the credentials in them. */
export function forViewer<T>(req: Request, data: T): T {
  if (req.headers.get(ROLE_HEADER) !== 'VIEWER') return data;
  const visit = (node: any): any => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object' || node instanceof Date) return node;
    return Object.fromEntries(Object.entries(node).map(([k, v]: [string, any]) => {
      if (k === 'auth') return [k, { type: v?.type ?? 'none' }];
      if (k === 'variables' && Array.isArray(v)) return [k, v.map((x) => ({ ...x, value: '' }))];
      return [k, visit(v)];
    }));
  };
  return redact(visit(JSON.parse(JSON.stringify(data))));
}
