import type { AssertionRule } from '../assertions-engine';
import { deref, flatten, operations, typesOf, type Operation, type Param } from './openapi';

/** Builds test requests from an OpenAPI document. Everything is derived from the document; nothing is sent. */
export type CaseKind = 'valid' | 'missing' | 'type' | 'boundary' | 'enum' | 'auth';
export const CASE_KINDS: Record<CaseKind, string> = {
  valid: 'Valid request', missing: 'Required value missing', type: 'Wrong data type', boundary: 'Outside minimum or maximum', enum: 'Value not in the allowed list', auth: 'Without credentials',
};
export interface GeneratedCase {
  operation: string; kind: CaseKind; name: string; method: string; url: string;
  headers: Row[]; queryParams: Row[]; bodyType: string; body: string; auth: any; assertions: AssertionRule[];
}
interface Row { key: string; value: string; enabled: boolean }

export const MAX_CASES = 500;

const FORMATS: Record<string, string> = {
  date: '2026-01-15', 'date-time': '2026-01-15T10:00:00Z', time: '10:00:00Z', email: 'user@example.com', uuid: '3fa85f64-5717-4562-b3fc-2c963f66afa6', uri: 'https://example.com', url: 'https://example.com',
  hostname: 'example.com', ipv4: '192.0.2.1', ipv6: '2001:db8::1', byte: 'dGVzdA==', password: 'Passw0rd!',
};

/** Smallest sensible value that satisfies a schema. `pattern` is not solved; those fields need an example. */
export function sample(doc: any, schema: any, depth = 0): any {
  const s = flatten(doc, schema);
  for (const known of [s.example, s.examples?.[0], s.default, s.const, s.enum?.[0]]) if (known !== undefined) return known;
  const alternative = s.oneOf?.[0] ?? s.anyOf?.[0];
  if (alternative) return sample(doc, alternative, depth + 1);
  const type = typesOf(s).find((t) => t !== 'null');
  if (type === 'object') {
    if (depth > 6) return {};
    const required = new Set(s.required ?? []);
    return Object.fromEntries(Object.entries<any>(s.properties ?? {})
      .filter(([name, p]) => !deref(doc, p).readOnly && (required.has(name) || depth < 3))
      .map(([name, p]) => [name, sample(doc, p, depth + 1)]));
  }
  if (type === 'array') return depth > 6 ? [] : Array.from({ length: Math.max(1, s.minItems ?? 1) }, () => sample(doc, s.items ?? {}, depth + 1));
  if (type === 'integer' || type === 'number') {
    const [low, high] = limits(s);
    const step = s.multipleOf ?? (type === 'integer' ? 1 : 0.5);
    const start = low?.value ?? Math.min(1, high?.value ?? 1);
    const n = low ? Math.ceil(start / step) * step : Math.floor(start / step) * step || (high && high.value < step ? 0 : step);
    return low?.exclusive && n === low.value ? n + step : n;
  }
  if (type === 'boolean') return true;
  const text = FORMATS[s.format] ?? 'example';
  return s.format ? text : text.padEnd(s.minLength ?? 0, 'x').slice(0, s.maxLength ?? undefined);
}

/** OpenAPI 3.0 writes exclusive limits as a flag, 3.1 as a number. */
function limits(s: any): Array<{ value: number; exclusive: boolean } | undefined> {
  return [['minimum', 'exclusiveMinimum'], ['maximum', 'exclusiveMaximum']].map(([plain, exclusive]) => {
    if (typeof s[exclusive] === 'number') return { value: s[exclusive], exclusive: true };
    return typeof s[plain] === 'number' ? { value: s[plain], exclusive: s[exclusive] === true } : undefined;
  });
}

/** Values the schema forbids, each with the reason. */
function invalidValues(doc: any, schema: any, valid: any): Array<{ kind: CaseKind; label: string; value: any }> {
  const s = flatten(doc, schema);
  const types = typesOf(s);
  const out: Array<{ kind: CaseKind; label: string; value: any }> = [];
  if (types.length && !types.includes('string')) out.push({ kind: 'type', label: `text instead of ${types.join(' or ')}`, value: 'not-valid' });
  else if (types.includes('string') && !types.some((t) => ['number', 'integer'].includes(t))) out.push({ kind: 'type', label: 'number instead of string', value: 12345 });
  if (Array.isArray(s.enum) && types.includes('string')) out.push({ kind: 'enum', label: 'value outside the allowed list', value: 'NOT_AN_ALLOWED_VALUE' });
  else if (types.includes('string') && !s.format) {
    if (s.minLength > 0) out.push({ kind: 'boundary', label: `shorter than ${s.minLength} characters`, value: 'x'.repeat(s.minLength - 1) });
    if (s.maxLength >= 0 && s.maxLength <= 10_000) out.push({ kind: 'boundary', label: `longer than ${s.maxLength} characters`, value: 'x'.repeat(s.maxLength + 1) });
  }
  if (types.includes('integer') || types.includes('number')) {
    const [low, high] = limits(s);
    if (low) out.push({ kind: 'boundary', label: `below ${low.value}`, value: low.exclusive ? low.value : low.value - 1 });
    if (high) out.push({ kind: 'boundary', label: `above ${high.value}`, value: high.exclusive ? high.value : high.value + 1 });
  }
  if (types.includes('array') && Array.isArray(valid)) {
    if (s.minItems > 0) out.push({ kind: 'boundary', label: `fewer than ${s.minItems} items`, value: valid.slice(0, s.minItems - 1) });
    if (s.maxItems >= 0 && s.maxItems <= 1000) out.push({ kind: 'boundary', label: `more than ${s.maxItems} items`, value: Array.from({ length: s.maxItems + 1 }, () => valid[0]) });
  }
  return out;
}

function authFor(doc: any, op: Operation): any {
  if (!op.security.length) return { type: 'none' };
  const names = op.security[0].split('+');
  const scheme = deref(doc, (doc.components?.securitySchemes ?? doc.securityDefinitions ?? {})[names[0]]);
  if (scheme.type === 'apiKey' && scheme.in !== 'cookie') return { type: 'apiKey', key: scheme.name, value: '{{apiKey}}', in: scheme.in === 'query' ? 'query' : 'header' };
  if (scheme.type === 'basic' || (scheme.type === 'http' && /basic/i.test(scheme.scheme))) return { type: 'basic', username: '{{username}}', password: '{{password}}' };
  return { type: 'bearer', token: '{{token}}' };
}

function baseUrl(doc: any): string {
  if (doc.swagger) return `${doc.schemes?.[0] ?? 'https'}://${doc.host ?? 'localhost'}${doc.basePath ?? ''}`.replace(/\/+$/, '');
  const server = doc.servers?.[0];
  const url = String(server?.url ?? '').replace(/\{([^}]+)\}/g, (_m, name) => server.variables?.[name]?.default ?? name);
  return (/^https?:/i.test(url) ? url : `http://localhost${url}`).replace(/\/+$/, '');
}

const text = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
const status = (operator: string, expected: number): AssertionRule => ({ type: 'status', operator, expected: String(expected) });
const REJECTED = [status('greaterOrEqual', 400), status('lessThan', 500)];

export function generateTests(doc: any, options: { kinds?: CaseKind[]; operations?: string[] } = {}) {
  const kinds = new Set(options.kinds?.length ? options.kinds : (Object.keys(CASE_KINDS) as CaseKind[]));
  const chosen = [...operations(doc).values()].filter((op) => !options.operations?.length || options.operations.includes(op.label));
  const auths = chosen.map((op) => authFor(doc, op));
  const shared = auths.find((a) => a.type !== 'none') ?? { type: 'none' };
  const variables = new Map<string, string>([['baseUrl', baseUrl(doc)]]);
  if (shared.type !== 'none') for (const value of Object.values<any>(shared)) for (const [, name] of String(value).matchAll(/\{\{(\w+)\}\}/g)) variables.set(name, '');
  const cases: GeneratedCase[] = [];
  const notes: string[] = [];

  chosen.forEach((op, index) => {
    const [method, path] = [op.label.split(' ')[0], op.label.slice(op.label.indexOf(' ') + 1)];
    const params = [...op.params.values()];
    const valueOf = (p: Param) => p.example ?? sample(doc, p.schema);
    // Real path values depend on the data in the target system, so they become variables to fill in once.
    const url = `{{baseUrl}}${path.replace(/\{([^}]+)\}/g, (_m, name) => `{{${name}}}`)}`;
    for (const p of params) if (p.in === 'path' && !variables.has(p.name)) variables.set(p.name, text(valueOf(p)));
    const rows = (where: string, change?: { name: string; value?: unknown }) => params
      .filter((p) => p.in === where && (p.required || p.name === change?.name))
      .filter((p) => !(change?.name === p.name && change.value === undefined))
      .map((p) => ({ key: p.name, value: text(change?.name === p.name ? change.value : valueOf(p)), enabled: true }));

    const contentTypes = Object.keys(op.body?.content ?? {});
    const jsonType = contentTypes.find((t) => /json/.test(t));
    const formType = contentTypes.find((t) => /form/.test(t));
    const bodySchema = op.body && (op.body.content[jsonType ?? formType ?? contentTypes[0]] ?? {});
    const validBody = bodySchema && sample(doc, bodySchema);
    const encode = (value: any): Pick<GeneratedCase, 'bodyType' | 'body'> => {
      if (!op.body) return { bodyType: 'none', body: '' };
      if (jsonType) return { bodyType: 'json', body: JSON.stringify(value, null, 2) };
      if (formType) return { bodyType: /multipart/.test(formType) ? 'form-data' : 'x-www-form-urlencoded', body: JSON.stringify(Object.entries(value ?? {}).map(([key, v]) => ({ key, value: text(v), type: 'text', enabled: true }))) };
      return { bodyType: 'raw', body: typeof value === 'string' ? value : '' };
    };
    const own = auths[index];
    const auth = own.type !== 'none' && JSON.stringify(own) === JSON.stringify(shared) ? { type: 'inherit' } : own;
    const add = (kind: CaseKind, detail: string, over: Partial<GeneratedCase> = {}) => {
      if (kinds.has(kind)) cases.push({ operation: op.label, kind, name: `${op.label}: ${detail}`, method, url, headers: rows('header'), queryParams: rows('query'), ...encode(validBody), auth, assertions: REJECTED, ...over });
    };

    const success = Object.keys(op.responses).filter((s) => /^2\d\d$/.test(s));
    add('valid', 'valid request', { assertions: success.length === 1 ? [status('equals', Number(success[0]))] : [status('greaterOrEqual', 200), status('lessThan', 300)] });
    if (own.type !== 'none') add('auth', 'without credentials', { auth: { type: 'none' }, assertions: [status('greaterOrEqual', 401), status('lessOrEqual', 403)] });

    for (const p of params) {
      const change = (value?: unknown) => {
        if (p.in === 'path') return { url: url.replace(`{{${p.name}}}`, encodeURIComponent(text(value))) };
        return p.in === 'query' ? { queryParams: rows('query', { name: p.name, value }) } : { headers: rows('header', { name: p.name, value }) };
      };
      if (!['path', 'query', 'header'].includes(p.in)) continue;
      if (p.required && p.in !== 'path') add('missing', `${p.in} "${p.name}" missing`, change());
      for (const bad of invalidValues(doc, p.schema, valueOf(p))) {
        // Everything in a URL or header is text, so "a number instead of a string" cannot be expressed there.
        if (typeof bad.value === 'number' && bad.kind === 'type') continue;
        if (p.in === 'path' && text(bad.value) === '') continue;
        add(bad.kind, `${p.in} "${p.name}" ${bad.label}`, change(bad.value));
      }
    }
    if (jsonType && validBody && typeof validBody === 'object' && !Array.isArray(validBody)) {
      const flat = flatten(doc, bodySchema);
      const required = new Set<string>(flat.required ?? []);
      if (op.body!.required) add('missing', 'empty body', encode({}));
      for (const [name, schema] of Object.entries<any>(flat.properties ?? {})) {
        if (deref(doc, schema).readOnly) continue;
        if (required.has(name)) {
          const { [name]: _gone, ...rest } = validBody;
          add('missing', `body "${name}" missing`, encode(rest));
        }
        for (const bad of invalidValues(doc, schema, validBody[name])) add(bad.kind, `body "${name}" ${bad.label}`, encode({ ...validBody, [name]: bad.value }));
      }
    } else if (op.body && !jsonType) notes.push(`${op.label}: only the valid request covers its ${contentTypes.join(', ')} body.`);
  });

  if (cases.length > MAX_CASES) notes.push(`Only the first ${MAX_CASES} of ${cases.length} tests are kept. Choose fewer operations or test types.`);
  return { cases: cases.slice(0, MAX_CASES), auth: shared, variables: [...variables].map(([key, value]) => ({ key, value })), notes };
}

/** The generated tests as an APIForge collection document, ready for the normal import. */
export function toCollection(name: string, generated: ReturnType<typeof generateTests>) {
  const folders = [...new Set(generated.cases.map((c) => c.operation))];
  return {
    apiforgeVersion: '2.0',
    variables: generated.variables,
    collection: {
      name, description: 'Generated from an OpenAPI specification', tags: ['generated', 'openapi'], auth: generated.auth,
      folders: folders.map((label, i) => ({ id: `f${i}`, parentId: null, name: label, order: i + 1 })),
      requests: generated.cases.map(({ operation, kind: _k, ...c }, i) => ({ ...c, folderId: `f${folders.indexOf(operation)}`, order: i + 1 })),
    },
  };
}
