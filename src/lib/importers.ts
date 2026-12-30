import type { ImportedFolderNode, ImportedRequestNode, NormalizedImportPlan } from './collection-importer';

/** Importers for HAR, Insomnia v4 and .http files, plus auth mapping shared with Postman. */

type Row = { key: string; value: string; enabled: boolean };
const row = (key: unknown, value: unknown, enabled = true): Row => ({ key: String(key ?? ''), value: String(value ?? ''), enabled });
const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
};
const isJson = (s: string) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

/** Postman field name -> APIForge field name, for auth types both tools support. */
const POSTMAN_AUTH: Record<string, Record<string, string>> = {
  digest: { username: 'username', password: 'password' },
  oauth1: { consumerKey: 'consumerKey', consumerSecret: 'consumerSecret', token: 'accessToken', tokenSecret: 'tokenSecret', signatureMethod: 'signatureMethod' },
  awsv4: { accessKey: 'accessKey', secretKey: 'secretKey', sessionToken: 'sessionToken', region: 'region', service: 'service' },
  jwt: { algorithm: 'algorithm', secret: 'secret', payload: 'payload' },
  oauth2: { grant_type: 'grantType', accessTokenUrl: 'tokenUrl', clientId: 'clientId', clientSecret: 'clientSecret', scope: 'scope', username: 'username', password: 'password', client_authentication: 'clientAuth' },
};

/** Returns null for a type APIForge cannot represent. */
export function advancedAuthFromPostman(type: string, node: any): any | null {
  const fields = POSTMAN_AUTH[type];
  if (!fields) return null;
  const source = Array.isArray(node) ? Object.fromEntries(node.map((x: any) => [x.key, x.value])) : node || {};
  if (type === 'oauth2') {
    if (!source.accessTokenUrl) return source.accessToken ? { type: 'bearer', token: String(source.accessToken) } : null;
    if (!['client_credentials', 'password_credentials'].includes(source.grant_type)) return null;
  }
  const auth: any = { type };
  for (const [from, to] of Object.entries(fields)) if (source[from] !== undefined) auth[to] = String(source[from]);
  if (auth.grantType === 'password_credentials') auth.grantType = 'password';
  return auth;
}

export function advancedAuthToPostman(auth: any): any | undefined {
  const fields = POSTMAN_AUTH[auth?.type];
  if (!fields) return undefined;
  const items = Object.entries(fields).flatMap(([to, from]) => {
    const value = auth.type === 'oauth2' && from === 'grantType' && auth[from] === 'password' ? 'password_credentials' : auth[from];
    return value === undefined ? [] : [{ key: to, value, type: 'string' }];
  });
  return { type: auth.type, [auth.type]: items };
}

function splitUrl(raw: string): { url: string; queryParams: Row[] } {
  const [url, query = ''] = raw.split('#')[0].split(/\?(.*)/s);
  return {
    url,
    queryParams: query.split('&').filter(Boolean).map((p) => {
      const i = p.indexOf('=');
      return i < 0 ? row(safeDecode(p), '') : row(safeDecode(p.slice(0, i)), safeDecode(p.slice(i + 1)));
    }),
  };
}

const request = (partial: Partial<ImportedRequestNode> & { name: string; url: string; order: number }): ImportedRequestNode => ({
  folderTempId: null, method: 'GET', headers: [], queryParams: [], bodyType: 'none', body: '', auth: { type: 'none' }, preScript: '', postScript: '', assertions: [], ...partial,
});

const formRows = (params: any[]) => params.filter((p) => p?.name && !p.disabled).map((p) => (p.fileName || p.type === 'file' ? { key: p.name, type: 'file', fileName: p.fileName?.split(/[\\/]/).pop() || 'file', enabled: true } : { key: p.name, value: String(p.value ?? ''), type: 'text', enabled: true }));

/** Works out the body type from a MIME type, shared by HAR and Insomnia. */
function bodyFrom(mime: string, text: string, params: any[]): { bodyType: string; body: string } {
  const type = mime.split(';')[0].trim().toLowerCase();
  if (type === 'multipart/form-data') return { bodyType: 'form-data', body: JSON.stringify(formRows(params)) };
  if (type === 'application/x-www-form-urlencoded') {
    const encoded = params.length ? params.filter((p) => p?.name && !p.disabled).map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(p.value ?? '')}`).join('&') : text;
    return { bodyType: 'x-www-form-urlencoded', body: encoded };
  }
  if (!text) return { bodyType: 'none', body: '' };
  if (type === 'application/graphql') return { bodyType: 'graphql', body: text };
  if (/json/.test(type) || (!type && isJson(text))) return { bodyType: 'json', body: text };
  if (/xml/.test(type)) return { bodyType: 'xml', body: text };
  return { bodyType: 'raw', body: text };
}

// Set by the browser or the HTTP client itself, so replaying them is wrong.
const SKIPPED_HEADERS = /^(:.*|host|connection|content-length|accept-encoding|sec-.*|upgrade-insecure-requests)$/i;
const STATIC_ASSET = /\.(js|mjs|css|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|map|mp4|webm)$/i;

export function planFromHar(doc: any): NormalizedImportPlan {
  const entries: any[] = doc?.log?.entries;
  if (!Array.isArray(entries)) throw new Error('Not a valid HAR file: "log.entries" is missing.');
  const warnings: string[] = [];
  const folders: ImportedFolderNode[] = [];
  const folderByHost = new Map<string, string>();
  const requests: ImportedRequestNode[] = [];
  const seen = new Set<string>();
  let assets = 0;
  let duplicates = 0;
  let sensitive = 0;

  for (const entry of entries) {
    const req = entry?.request;
    let parsed: URL;
    try {
      parsed = new URL(req.url);
    } catch {
      warnings.push(`Skipped an entry with an invalid URL: ${String(req?.url).slice(0, 80)}`);
      continue;
    }
    if (!/^https?:$/.test(parsed.protocol) || STATIC_ASSET.test(parsed.pathname) || ['image', 'font', 'stylesheet', 'script', 'media'].includes(entry._resourceType)) {
      assets++;
      continue;
    }
    const key = `${req.method} ${req.url} ${req.postData?.text ?? ''}`;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    if (!folderByHost.has(parsed.host)) {
      const tempId = `host_${folderByHost.size + 1}`;
      folderByHost.set(parsed.host, tempId);
      folders.push({ tempId, parentTempId: null, name: parsed.host, order: folderByHost.size });
    }
    const headers = (req.headers || []).filter((h: any) => h?.name && !SKIPPED_HEADERS.test(h.name)).map((h: any) => row(h.name, h.value));
    if (headers.some((h: Row) => /^(authorization|cookie)$/i.test(h.key))) sensitive++;
    requests.push(request({
      folderTempId: folderByHost.get(parsed.host)!,
      name: `${req.method} ${parsed.pathname}`,
      method: String(req.method || 'GET').toUpperCase(),
      ...splitUrl(req.url),
      headers: headers.filter((h: Row) => !(h.key.toLowerCase() === 'content-type' && /multipart/i.test(h.value))),
      ...bodyFrom(req.postData?.mimeType || '', req.postData?.text || '', req.postData?.params || []),
      order: requests.length + 1,
    }));
  }
  if (assets) warnings.push(`Skipped ${assets} static asset or non-HTTP request(s).`);
  if (duplicates) warnings.push(`Skipped ${duplicates} repeated request(s).`);
  if (sensitive) warnings.push(`${sensitive} request(s) contain recorded cookies or authorization headers from your browser session. Replace them with environment variables before sharing.`);
  if (!requests.length) throw new Error('The HAR file contains no API requests.');
  return { detectedFormat: 'har', name: `HAR import: ${folders[0].name}`, description: `Imported from ${doc.log.creator?.name || 'a HAR file'}`, tags: ['har'], folders, requests, variables: [], warnings };
}

export function planFromInsomnia(doc: any): NormalizedImportPlan {
  const resources: any[] = doc?.resources;
  if (!Array.isArray(resources)) throw new Error('Only Insomnia v4 JSON exports are supported. In Insomnia choose Export, then "Insomnia v4 (JSON)".');
  const warnings: string[] = [];
  const unsupportedTags = new Set<string>();
  // Insomnia: {{ _.name }} or {{ name }}. Template tags {% ... %} have no equivalent.
  const convert = (value: any): string => {
    const text = String(value ?? '');
    for (const m of text.matchAll(/\{%\s*(\w+)/g)) unsupportedTags.add(m[1]);
    return text.replace(/\{\{\s*(?:_\.)?([\w.[\]-]+)\s*\}\}/g, '{{$1}}');
  };
  const of = (type: string) => resources.filter((r) => r?._type === type);
  const groups = of('request_group');
  const groupIds = new Set(groups.map((g) => g._id));
  const folders = groups.map((g, i) => ({ tempId: g._id, parentTempId: groupIds.has(g.parentId) ? g.parentId : null, name: g.name || `Folder ${i + 1}`, order: i + 1 }));

  const auth = (a: any, name: string) => {
    if (!a?.type || a.disabled || a.type === 'none') return { type: 'none' };
    switch (a.type) {
      case 'bearer': return { type: 'bearer', token: convert(a.token) };
      case 'basic':
      case 'digest': return { type: a.type, username: convert(a.username), password: convert(a.password) };
      case 'apikey': return { type: 'apiKey', key: convert(a.key), value: convert(a.value), in: a.addTo === 'queryParams' ? 'query' : 'header' };
      case 'iam': return { type: 'awsv4', accessKey: convert(a.accessKeyId), secretKey: convert(a.secretAccessKey), sessionToken: convert(a.sessionToken), region: convert(a.region), service: convert(a.service) };
      case 'oauth2':
        if (['client_credentials', 'password'].includes(a.grantType)) {
          return { type: 'oauth2', grantType: a.grantType, tokenUrl: convert(a.accessTokenUrl), clientId: convert(a.clientId), clientSecret: convert(a.clientSecret), scope: convert(a.scope), username: convert(a.username), password: convert(a.password) };
        }
    }
    warnings.push(`"${name}": ${a.type}${a.grantType ? ` (${a.grantType})` : ''} authentication was not imported.`);
    return { type: 'none' };
  };

  const requests = of('request').map((r, i) => {
    const { url, queryParams } = splitUrl(convert(r.url));
    const params = (r.body?.params || []).map((p: any) => ({ ...p, name: convert(p.name), value: convert(p.value) }));
    if (params.some((p: any) => p.type === 'file')) warnings.push(`"${r.name}": choose the file for its form-data field again.`);
    return request({
      folderTempId: groupIds.has(r.parentId) ? r.parentId : null,
      name: r.name || url,
      method: String(r.method || 'GET').toUpperCase(),
      url,
      queryParams: [...queryParams, ...(r.parameters || []).filter((p: any) => p?.name).map((p: any) => row(convert(p.name), convert(p.value), !p.disabled))],
      headers: (r.headers || []).filter((h: any) => h?.name).map((h: any) => row(convert(h.name), convert(h.value), !h.disabled)),
      ...bodyFrom(r.body?.mimeType || '', convert(r.body?.text), params),
      auth: auth(r.authentication, r.name),
      order: i + 1,
    });
  });
  const variables = new Map<string, string>();
  const flatten = (data: any, prefix = '') => Object.entries(data || {}).forEach(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? flatten(v, `${prefix}${k}.`) : variables.set(prefix + k, convert(typeof v === 'string' ? v : JSON.stringify(v)))));
  of('environment').forEach((e) => flatten(e.data));
  if (of('environment').length > 1) warnings.push('All Insomnia environments were merged into one. Split them on the Environments page if needed.');
  if (unsupportedTags.size) warnings.push(`Insomnia template tags were left as text: ${[...unsupportedTags].join(', ')}.`);
  for (const [type, label] of [['grpc_request', 'gRPC'], ['websocket_request', 'WebSocket']]) {
    const n = of(type).length;
    if (n) warnings.push(`${n} ${label} request(s) were not imported.`);
  }
  if (!requests.length) throw new Error('The Insomnia export contains no HTTP requests.');
  return { detectedFormat: 'insomnia', name: of('workspace')[0]?.name || 'Insomnia import', description: of('workspace')[0]?.description || 'Imported from Insomnia', tags: ['insomnia'], folders, requests, variables: [...variables].map(([key, value]) => ({ key, value })), warnings };
}

const REQUEST_LINE = /^(?:(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|QUERY)\s+)?((?:https?:\/\/|\{\{)\S*)(?:\s+HTTP\/[\d.]+)?\s*$/;
export const looksLikeHttpFile = (text: string) => /^###/m.test(text) || (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(https?:\/\/|\{\{)/m.test(text) && !/^\s*curl\s/m.test(text));

/** VS Code REST Client / JetBrains HTTP Client files. */
export function planFromHttpFile(text: string): NormalizedImportPlan {
  const warnings: string[] = [];
  const variables: Array<{ key: string; value: string }> = [];
  const requests: ImportedRequestNode[] = [];
  let title = '';
  for (const block of `\n${text.replace(/\r\n/g, '\n')}`.split(/\n(?=###)/)) {
    const lines = block.split('\n');
    title = '';
    let i = 0;
    let req: ImportedRequestNode | null = null;
    for (; i < lines.length; i++) {
      const line = lines[i].trim();
      const variable = /^@([\w-]+)\s*=\s*(.*)$/.exec(line);
      if (variable) variables.push({ key: variable[1], value: variable[2] });
      else if (/^###/.test(line)) title = line.replace(/^#+\s*/, '');
      else if (/^(#|\/\/)/.test(line)) title = /@name\s+(.+)/.exec(line)?.[1] ?? title;
      else if (line) {
        const m = REQUEST_LINE.exec(line);
        if (!m) {
          warnings.push(`Skipped a block that does not start with a request line: "${line.slice(0, 60)}"`);
          break;
        }
        // Query strings may continue on indented lines starting with ? or &.
        let url = m[2];
        while (/^\s+[?&]/.test(lines[i + 1] || '')) url += lines[++i].trim();
        const split = splitUrl(url);
        req = request({ name: title || `${m[1] || 'GET'} ${split.url.replace(/^https?:\/\/[^/]+/, '') || '/'}`, method: m[1] || 'GET', ...split, order: requests.length + 1 });
        i++;
        break;
      }
    }
    if (!req) continue;
    for (; i < lines.length && lines[i].trim(); i++) {
      const h = /^([^:\s]+)\s*:\s*(.*)$/.exec(lines[i].trim());
      if (h) req.headers.push(row(h[1], h[2]));
    }
    let body = lines.slice(i + 1).join('\n').trim();
    if (/^(> \{%|<> )/m.test(body)) {
      warnings.push(`"${req.name}": response handler scripts were not imported.`);
      body = body.split(/^(?:> \{%|<> )/m)[0].trim();
    }
    const type = req.headers.find((h) => h.key.toLowerCase() === 'content-type')?.value || '';
    if (/^<\s+\S/.test(body) || /multipart/i.test(type)) {
      warnings.push(`"${req.name}": the file or multipart body was not imported.`);
    } else if (body) Object.assign(req, bodyFrom(type, body, []));
    requests.push(req);
  }
  if (!requests.length) throw new Error('No requests were found in the .http file.');
  return { detectedFormat: 'http', name: 'HTTP file import', description: 'Imported from an .http file', tags: ['http'], folders: [], requests, variables, warnings };
}

const SECRET_KEY = /token|secret|passw|api_?key|auth|bearer|credential/i;
export interface ParsedEnvironment { name: string; variables: Array<{ key: string; value: string; isSecret: boolean; enabled: boolean }> }

/** Postman environment JSON, a flat JSON object, or a .env file. */
export function parseEnvironment(text: string): ParsedEnvironment {
  const make = (key: string, value: unknown, secret = false, enabled = true) => ({ key: key.trim(), value: typeof value === 'string' ? value : JSON.stringify(value ?? ''), isSecret: secret || SECRET_KEY.test(key), enabled });
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    let doc: any;
    try {
      doc = JSON.parse(trimmed);
    } catch {
      throw new Error('The file is not valid JSON.');
    }
    if (Array.isArray(doc.values)) return { name: doc.name || 'Imported environment', variables: doc.values.filter((v: any) => v?.key).map((v: any) => make(String(v.key), v.value ?? '', v.type === 'secret', v.enabled !== false)) };
    if (doc.info || doc.openapi || doc.swagger || doc.log || doc.resources) throw new Error('This is a collection, not an environment. Use Import Collection instead.');
    return { name: 'Imported environment', variables: Object.entries(doc).map(([k, v]) => make(k, v)) };
  }
  const variables = trimmed.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || /^\s*#/.test(line)) return [];
    const quoted = /^(['"])(.*)\1$/.exec(m[2]);
    return [make(m[1], quoted ? quoted[2] : m[2].replace(/\s+#.*$/, ''))];
  });
  if (!variables.length) throw new Error('No variables were found. Supported: Postman environment JSON, a flat JSON object, or a .env file.');
  return { name: 'Imported environment', variables };
}
