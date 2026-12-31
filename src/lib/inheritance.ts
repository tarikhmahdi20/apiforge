/** Auth and scripts that requests take over from their folders and collection. Pure, so exports can use it in the browser. */
export interface Inheritable { auth?: any; preScript?: string; postScript?: string }
interface FolderNode extends Inheritable { id: string; parentId?: string | null }
export interface InheritanceSource extends Inheritable { folders?: FolderNode[] }

/** The folders above a request, outermost first. */
function folderChain(source: InheritanceSource, folderId?: string | null): FolderNode[] {
  const byId = new Map((source.folders ?? []).map((f) => [f.id, f]));
  const chain: FolderNode[] = [];
  for (let f = byId.get(folderId ?? ''); f && !chain.includes(f); f = byId.get(f.parentId ?? '')) chain.unshift(f);
  return chain;
}

/** Folders without a choice of their own pass their parent's auth through; "none" stops it. */
const decides = (auth: any) => !!auth?.type && auth.type !== 'inherit';

export function effectiveAuth(auth: any, source: InheritanceSource | null | undefined, folderId?: string | null): any {
  if (auth?.type !== 'inherit') return auth;
  const levels = source ? [source, ...folderChain(source, folderId)] : [];
  return levels.reverse().find((l) => decides(l.auth))?.auth ?? { type: 'none' };
}

/** Outer scripts run first: collection, then folders, then the request's own. */
export function outerScripts(source: InheritanceSource | null | undefined, folderId?: string | null): { preScripts: string[]; postScripts: string[] } {
  const levels = source ? [source, ...folderChain(source, folderId)] : [];
  const pick = (key: 'preScript' | 'postScript') => levels.map((l) => l[key] ?? '').filter((s) => s.trim());
  return { preScripts: pick('preScript'), postScripts: pick('postScript') };
}
