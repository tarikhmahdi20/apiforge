import { validateJsonSchema } from './json-schema';

/** OpenAPI 3.x / Swagger 2.0 contract tools: breaking-change detection and response validation. */

export type Severity = 'breaking' | 'warning' | 'info';
export interface ContractChange {
  severity: Severity;
  operation: string;
  location: string;
  message: string;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace'];

export interface Param { name: string; in: string; required: boolean; schema: any; example?: unknown }
export interface Operation {
  label: string;
  deprecated: boolean;
  params: Map<string, Param>;
  body: { required: boolean; content: Record<string, any> } | null;
  responses: Record<string, Record<string, any>>;
  security: string[];
}

export function assertOpenApiDocument(doc: any) {
  if (!doc || typeof doc !== 'object' || (!doc.openapi && !doc.swagger)) throw new Error('Not an OpenAPI or Swagger document: the "openapi" or "swagger" field is missing.');
  if (!doc.paths || typeof doc.paths !== 'object') throw new Error('The document has no "paths".');
}

export function deref(doc: any, node: any): any {
  for (let i = 0; node?.$ref && i < 20; i++) {
    if (!String(node.$ref).startsWith('#/')) return {}; // external files are not loaded
    node = String(node.$ref).slice(2).split('/').reduce((o, k) => o?.[decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~')], doc);
  }
  return node ?? {};
}

/** Swagger 2 puts schema keywords directly on the parameter. */
const inlineSchema = (p: any) => Object.fromEntries(
  ['type', 'format', 'enum', 'items', 'default', 'pattern', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'multipleOf'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]])
);

const contentSchemas = (content: any) => Object.fromEntries(Object.entries<any>(content || {}).map(([type, media]) => [type.split(';')[0].trim().toLowerCase(), media?.schema ?? {}]));

export function operations(doc: any): Map<string, Operation> {
  const result = new Map<string, Operation>();
  for (const [path, rawItem] of Object.entries<any>(doc.paths || {})) {
    const item = deref(doc, rawItem);
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const params = new Map<string, Param>();
      let body: Operation['body'] = null;
      const formFields: Record<string, any> = {};
      const requiredFields: string[] = [];
      for (const raw of [...(item.parameters || []), ...(op.parameters || [])]) {
        const p = deref(doc, raw);
        if (p.in === 'body') body = { required: !!p.required, content: { 'application/json': p.schema ?? {} } };
        else if (p.in === 'formData') {
          formFields[p.name] = inlineSchema(p);
          if (p.required) requiredFields.push(p.name);
        } else if (p.name) {
          const name = p.in === 'header' ? p.name.toLowerCase() : p.name;
          params.set(`${p.in}:${name}`, { name: p.name, in: p.in, required: !!p.required || p.in === 'path', schema: p.schema ?? inlineSchema(p), example: p.example ?? deref(doc, Object.values<any>(p.examples ?? {})[0]).value });
        }
      }
      if (Object.keys(formFields).length) {
        body = { required: requiredFields.length > 0, content: { form: { type: 'object', properties: formFields, required: requiredFields } } };
      }
      if (op.requestBody) {
        const rb = deref(doc, op.requestBody);
        body = { required: !!rb.required, content: contentSchemas(rb.content) };
      }
      const responses = Object.fromEntries(
        Object.entries<any>(op.responses || {}).map(([status, raw]) => {
          const r = deref(doc, raw);
          return [status.toLowerCase(), r.schema ? { 'application/json': r.schema } : contentSchemas(r.content)];
        })
      );
      const security = (op.security ?? doc.security ?? []) as any[];
      // Path parameter names do not matter to callers, so /a/{id} and /a/{userId} are the same operation.
      result.set(`${method} ${path.replace(/\{[^}]+\}/g, '{}').replace(/\/+$/, '') || '/'}`, {
        label: `${method.toUpperCase()} ${path}`,
        deprecated: !!op.deprecated,
        params,
        body,
        responses,
        // An empty requirement object means "no authentication" is accepted.
        security: security.some((s) => Object.keys(s).length === 0) ? [] : security.map((s) => Object.keys(s).sort().join('+')).sort(),
      });
    }
  }
  return result;
}

/** Resolves $ref and folds allOf into one object schema. */
export function flatten(doc: any, schema: any, depth = 0): any {
  const s = deref(doc, schema);
  if (!Array.isArray(s.allOf) || depth > 10) return s;
  const { allOf, ...own } = s;
  return allOf.map((x: any) => flatten(doc, x, depth + 1)).concat(own).reduce((acc: any, part: any) => ({
    ...acc,
    ...part,
    ...(acc.properties || part.properties ? { properties: { ...acc.properties, ...part.properties } } : {}),
    ...(acc.required || part.required ? { required: [...new Set([...(acc.required || []), ...(part.required || [])])] } : {}),
  }), {});
}

export function typesOf(s: any): string[] {
  const types = s.type ? [s.type].flat() : s.properties ? ['object'] : s.items ? ['array'] : [];
  return s.nullable && types.length ? [...types, 'null'] : types;
}
const covers = (wide: string[], type: string) => wide.length === 0 || wide.includes(type) || (type === 'integer' && wide.includes('number'));

export function diffOpenApi(before: any, after: any): { changes: ContractChange[]; summary: Record<Severity, number>; compatible: boolean } {
  assertOpenApiDocument(before);
  assertOpenApiDocument(after);
  const changes: ContractChange[] = [];
  let operation = '';
  const add = (severity: Severity, location: string, message: string) => changes.push({ severity, operation, location, message });

  const compare = (a0: any, b0: any, dir: 'request' | 'response', at: string, seen: Set<string>) => {
    if (a0?.$ref && b0?.$ref) {
      const key = `${a0.$ref}|${b0.$ref}`;
      if (seen.has(key)) return;
      seen = new Set(seen).add(key);
    }
    if (at.split('.').length > 25) return;
    const a = flatten(before, a0);
    const b = flatten(after, b0);
    const req = dir === 'request';

    const [ta, tb] = [typesOf(a), typesOf(b)];
    // Requests may only accept more types; responses may only return fewer.
    const [must, within] = req ? [ta, tb] : [tb, ta];
    const lost = must.filter((t) => !covers(within, t));
    if (lost.length || (must.length === 0 && within.length > 0)) {
      add('breaking', at, `Type changed from ${ta.join(' | ') || 'any'} to ${tb.join(' | ') || 'any'}`);
      if (!lost.every((t) => t === 'null')) return;
    }
    if (a.format !== b.format && (a.format || b.format)) add('warning', at, `Format changed from ${a.format || 'none'} to ${b.format || 'none'}`);

    if (Array.isArray(a.enum) || Array.isArray(b.enum)) {
      const removed = (a.enum || []).filter((v: any) => b.enum && !b.enum.includes(v));
      const added = (b.enum || []).filter((v: any) => a.enum && !a.enum.includes(v));
      if (removed.length) add(req ? 'breaking' : 'info', at, `Allowed values removed: ${removed.join(', ')}`);
      if (added.length) add(req ? 'info' : 'warning', at, `Allowed values added: ${added.join(', ')}`);
      if (!a.enum) add(req ? 'breaking' : 'info', at, 'Restricted to a fixed set of values');
      if (!b.enum) add(req ? 'info' : 'warning', at, 'No longer limited to a fixed set of values');
    }

    for (const [key, tighter] of [['minimum', 1], ['minLength', 1], ['minItems', 1], ['maximum', -1], ['maxLength', -1], ['maxItems', -1]] as const) {
      if (a[key] === b[key]) continue;
      const tightened = b[key] !== undefined && (a[key] === undefined || (b[key] - a[key]) * tighter > 0);
      add(tightened === req ? (req ? 'breaking' : 'warning') : 'info', at, `${key} changed from ${a[key] ?? 'none'} to ${b[key] ?? 'none'}`);
    }
    if (a.pattern !== b.pattern && (a.pattern || b.pattern)) add('warning', at, `Pattern changed from ${a.pattern || 'none'} to ${b.pattern || 'none'}`);
    for (const key of ['oneOf', 'anyOf']) {
      if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) add('warning', at, `${key} alternatives changed; review by hand`);
    }

    const [pa, pb] = [a.properties || {}, b.properties || {}];
    const [ra, rb] = [new Set<string>(a.required || []), new Set<string>(b.required || [])];
    for (const name of Object.keys(pa)) {
      const where = `${at}.${name}`;
      if (!(name in pb)) {
        add(req ? 'warning' : 'breaking', where, req ? 'Field removed; it may be ignored or rejected' : 'Field removed');
        continue;
      }
      if (req && !ra.has(name) && rb.has(name)) add('breaking', where, 'Field is now required');
      if (!req && ra.has(name) && !rb.has(name)) add('breaking', where, 'Field is no longer guaranteed (required became optional)');
      if (req && ra.has(name) && !rb.has(name)) add('info', where, 'Field is now optional');
      compare(pa[name], pb[name], dir, where, seen);
    }
    for (const name of Object.keys(pb)) {
      if (name in pa) continue;
      if (req && rb.has(name)) add('breaking', `${at}.${name}`, 'New required field');
      else add('info', `${at}.${name}`, req ? 'New optional field' : 'New field');
    }
    if (a.items && b.items) compare(a.items, b.items, dir, `${at}[]`, seen);
  };

  const opsA = operations(before);
  const opsB = operations(after);
  for (const [key, a] of opsA) {
    operation = a.label;
    const b = opsB.get(key);
    if (!b) {
      add('breaking', 'operation', a.deprecated ? 'Deprecated operation removed' : 'Operation removed');
      continue;
    }
    if (!a.deprecated && b.deprecated) add('info', 'operation', 'Operation is now deprecated');

    for (const [id, p] of a.params) {
      if (p.in === 'path') continue;
      const next = b.params.get(id);
      const at = `${p.in} parameter ${p.name}`;
      if (!next) add('warning', at, 'Parameter removed');
      else {
        if (!p.required && next.required) add('breaking', at, 'Parameter is now required');
        compare(p.schema, next.schema, 'request', at, new Set());
      }
    }
    // Path parameters are matched by position because their names are not part of the contract.
    const pathParams = (op: Operation) => [...op.label.matchAll(/\{([^}]+)\}/g)].map((m) => op.params.get(`path:${m[1]}`));
    const nextPath = pathParams(b);
    pathParams(a).forEach((p, i) => p && nextPath[i] && compare(p.schema, nextPath[i].schema, 'request', `path parameter ${p.name}`, new Set()));
    for (const [id, p] of b.params) {
      if (p.in !== 'path' && !a.params.has(id)) add(p.required ? 'breaking' : 'info', `${p.in} parameter ${p.name}`, p.required ? 'New required parameter' : 'New optional parameter');
    }

    if (b.body?.required && !a.body?.required) add('breaking', 'request body', a.body ? 'Request body is now required' : 'New required request body');
    else if (a.body && !b.body) add('warning', 'request body', 'Request body removed');
    else if (!a.body && b.body) add('info', 'request body', 'New optional request body');
    if (a.body && b.body) {
      for (const type of Object.keys(a.body.content)) {
        if (!(type in b.body.content)) add('breaking', 'request body', `Content type ${type} is no longer accepted`);
        else compare(a.body.content[type], b.body.content[type], 'request', `request body (${type}) $`, new Set());
      }
    }

    for (const [status, content] of Object.entries(a.responses)) {
      const next = b.responses[status];
      if (!next) {
        add(/^2/.test(status) ? 'breaking' : 'warning', `response ${status}`, 'Response removed');
        continue;
      }
      for (const type of Object.keys(content)) {
        if (!(type in next)) add('breaking', `response ${status}`, `Content type ${type} is no longer returned`);
        else compare(content[type], next[type], 'response', `response ${status} $`, new Set());
      }
    }
    for (const status of Object.keys(b.responses)) if (!(status in a.responses)) add('info', `response ${status}`, 'New response');

    if (JSON.stringify(a.security) !== JSON.stringify(b.security)) {
      const accepted = b.security.length === 0 || (a.security.length > 0 && a.security.every((s) => b.security.includes(s)));
      add(accepted ? 'info' : 'breaking', 'security', `Authentication changed from ${a.security.join(' or ') || 'none'} to ${b.security.join(' or ') || 'none'}`);
    }
  }
  for (const [key, b] of opsB) {
    if (opsA.has(key)) continue;
    operation = b.label;
    add('info', 'operation', 'New operation');
  }

  const order: Severity[] = ['breaking', 'warning', 'info'];
  changes.sort((x, y) => order.indexOf(x.severity) - order.indexOf(y.severity));
  const summary = Object.fromEntries(order.map((s) => [s, changes.filter((c) => c.severity === s).length])) as Record<Severity, number>;
  return { changes, summary, compatible: summary.breaking === 0 };
}

const NAME_MAPS = new Set(['properties', 'patternProperties', 'definitions', 'schemas', '$defs']);
const LITERALS = new Set(['enum', 'const', 'default', 'required']);
const DROPPED = new Set(['nullable', 'example', 'examples', 'discriminator', 'xml', 'externalDocs']);

/** Rewrites OpenAPI 3.0 / Swagger dialect keywords as standard JSON Schema. */
function toJsonSchema(node: any): any {
  if (Array.isArray(node)) return node.map(toJsonSchema);
  if (!node || typeof node !== 'object') return node;
  const out: any = {};
  for (const [k, v] of Object.entries<any>(node)) {
    // Keys inside these maps are user-chosen names, so a field called "example" must survive.
    if (NAME_MAPS.has(k) && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v).map(([name, sub]) => [name, toJsonSchema(sub)]));
    else if (LITERALS.has(k)) out[k] = v;
    else if (!DROPPED.has(k)) out[k] = toJsonSchema(v);
  }
  if (node.nullable === true) {
    if (out.type) out.type = [...[out.type].flat(), 'null'];
    else if (out.$ref || out.allOf || out.oneOf || out.anyOf) return { anyOf: [out, { type: 'null' }] };
    if (Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
  }
  for (const [flag, limit] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) {
    if (typeof out[flag] !== 'boolean') continue;
    if (out[flag] && out[limit] !== undefined) {
      out[flag] = out[limit];
      delete out[limit];
    } else delete out[flag];
  }
  return out;
}

const basePaths = (doc: any): string[] => {
  const urls: string[] = doc.swagger ? [doc.basePath || '/'] : (doc.servers || []).map((s: any) => String(s.url || '/'));
  return [...new Set([...urls.map((u) => {
    try {
      return new URL(u.replace(/\{[^}]+\}/g, 'x'), 'http://x').pathname.replace(/\/+$/, '');
    } catch {
      return '';
    }
  }), ''])];
};

/** Finds the operation for a real URL. Literal segments win over {parameters}. */
export function findOperation(doc: any, method: string, url: string) {
  const pathname = new URL(url).pathname.replace(/\/+$/, '') || '/';
  const verb = method.toLowerCase();
  const candidates = Object.keys(doc.paths || {})
    .filter((p) => deref(doc, doc.paths[p])[verb])
    .sort((a, b) => (a.match(/\{/g)?.length ?? 0) - (b.match(/\{/g)?.length ?? 0) || b.length - a.length);
  for (const base of basePaths(doc)) {
    for (const template of candidates) {
      const pattern = (base + template).replace(/\/+$/, '').split(/\{[^}]+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+');
      if (new RegExp(`^${pattern || '/'}$`).test(pathname)) return { template, operation: deref(doc, doc.paths[template])[verb] };
    }
  }
  return null;
}

export interface ContractResult { valid: boolean; operation: string | null; errors: string[] }

/** Checks one real response against the specification. */
export function validateResponse(doc: any, response: { method: string; url: string; status: number; contentType: string; body: unknown }): ContractResult {
  const found = findOperation(doc, response.method, response.url);
  if (!found) return { valid: false, operation: null, errors: [`${response.method} ${new URL(response.url).pathname} is not defined in the specification`] };
  const label = `${response.method.toUpperCase()} ${found.template}`;
  const responses = found.operation.responses || {};
  const raw = responses[response.status] ?? responses[`${String(response.status)[0]}XX`] ?? responses[`${String(response.status)[0]}xx`] ?? responses.default;
  if (!raw) return { valid: false, operation: label, errors: [`Status ${response.status} is not documented (documented: ${Object.keys(responses).join(', ') || 'none'})`] };

  const spec = deref(doc, raw);
  const type = response.contentType.split(';')[0].trim().toLowerCase();
  let schema = spec.schema;
  if (!schema && spec.content) {
    const types = contentSchemas(spec.content);
    schema = types[type] ?? types[`${type.split('/')[0]}/*`] ?? types['*/*'];
    if (!schema && Object.keys(types).length) return { valid: false, operation: label, errors: [`Content type ${type || '(none)'} is not documented (documented: ${Object.keys(types).join(', ')})`] };
  }
  if (!schema || !/json/.test(type || 'json')) return { valid: true, operation: label, errors: [] };

  const root = toJsonSchema({ components: { schemas: doc.components?.schemas ?? {} }, definitions: doc.definitions ?? {} });
  const converted = toJsonSchema(schema);
  const { valid, errors } = validateJsonSchema(
    { ...(String(doc.openapi || '').startsWith('3.1') ? { $schema: 'https://json-schema.org/draft/2020-12/schema' } : {}), ...root, allOf: [converted] },
    response.body
  );
  return { valid, operation: label, errors };
}
