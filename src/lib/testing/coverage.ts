import { findOperation, operations } from './openapi';

export interface Hit { method: string; url: string; status: number }
export interface OperationCoverage { label: string; deprecated: boolean; hits: number; responses: Array<{ status: string; covered: boolean }>; undocumented: number[] }
export interface Coverage {
  operations: OperationCoverage[];
  /** Calls the specification does not describe. */
  unknown: string[];
  summary: { operations: number; coveredOperations: number; responses: number; coveredResponses: number };
}

/** Which operations and documented responses the given calls have exercised. */
export function specCoverage(doc: any, hits: Hit[]): Coverage {
  const list = new Map([...operations(doc).values()].map((op) => [op.label, { label: op.label, deprecated: op.deprecated, hits: 0, documented: Object.keys(op.responses), seen: new Set<string>(), undocumented: new Set<number>() }]));
  const unknown = new Set<string>();
  const cache = new Map<string, string | null>();
  for (const { method, url, status } of hits) {
    if (!status) continue; // no response arrived
    let pathname: string;
    try {
      pathname = new URL(url).pathname;
    } catch {
      continue;
    }
    const key = `${method.toUpperCase()} ${pathname}`;
    if (!cache.has(key)) {
      const found = findOperation(doc, method, url);
      cache.set(key, found && `${method.toUpperCase()} ${found.template}`);
    }
    const op = list.get(cache.get(key) ?? '');
    if (!op) {
      unknown.add(key);
      continue;
    }
    op.hits++;
    const match = [String(status), `${String(status)[0]}xx`, 'default'].find((s) => op.documented.includes(s));
    if (match) op.seen.add(match);
    else op.undocumented.add(status);
  }
  const result = [...list.values()].map((op) => ({
    label: op.label, deprecated: op.deprecated, hits: op.hits, responses: op.documented.map((status) => ({ status, covered: op.seen.has(status) })), undocumented: [...op.undocumented],
  }));
  const responses = result.flatMap((o) => o.responses);
  return {
    operations: result.sort((a, b) => Math.sign(a.hits) - Math.sign(b.hits)),
    unknown: [...unknown].slice(0, 100),
    summary: { operations: result.length, coveredOperations: result.filter((o) => o.hits > 0).length, responses: responses.length, coveredResponses: responses.filter((r) => r.covered).length },
  };
}
