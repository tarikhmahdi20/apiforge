import yaml from 'js-yaml';
import { advancedAuthToPostman } from './importers';
import { buildCurlFromRequest } from './curl-parser';
import { effectiveAuth } from './inheritance';
import { publicRequest } from './security/public-docs';

export interface ExportableRequest {
  id?: string;
  folderId?: string | null;
  name: string;
  method: string;
  url: string;
  headers?: any;
  queryParams?: any;
  bodyType?: string;
  body?: string;
  auth?: any;
  preScript?: string;
  postScript?: string;
  assertions?: any;
  settings?: any;
  order?: number;
}

export interface ExportableFolder {
  id: string;
  parentId?: string | null;
  name: string;
  order?: number;
  auth?: any;
  preScript?: string;
  postScript?: string;
}

export interface ExportableCollection {
  id?: string;
  name: string;
  description?: string | null;
  tags?: string[];
  auth?: any;
  preScript?: string;
  postScript?: string;
  folders?: ExportableFolder[];
  requests?: ExportableRequest[];
}

function jsonArray(text: string): any[] | null {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Undefined means "inherit", which Postman expresses by leaving auth out. */
function toPostmanAuth(auth: any): any {
  if (!auth?.type || auth.type === 'inherit') return undefined;
  if (auth.type === 'none') return { type: 'noauth' };
  if (auth.type === 'bearer') return { type: 'bearer', bearer: [{ key: 'token', value: auth.token || '', type: 'string' }] };
  const strings = (values: Record<string, string>) => Object.entries(values).map(([key, value]) => ({ key, value, type: 'string' }));
  if (auth.type === 'basic') return { type: 'basic', basic: strings({ username: auth.username || '', password: auth.password || '' }) };
  if (auth.type === 'apiKey') return { type: 'apikey', apikey: strings({ key: auth.key || '', value: auth.value || '', in: auth.in || 'header' }) };
  return advancedAuthToPostman(auth);
}

function toPostmanEvents({ preScript, postScript }: { preScript?: string; postScript?: string }) {
  const events = [['prerequest', preScript], ['test', postScript]].filter(([, code]) => code?.trim());
  return events.length ? events.map(([listen, code]) => ({ listen, script: { type: 'text/javascript', exec: code!.split('\n') } })) : undefined;
}

function toPostmanRequestItem(req: ExportableRequest) {
  const method = (req.method || 'GET').toUpperCase();
  const headersArr = Array.isArray(req.headers)
    ? req.headers.map((h: any) => ({
        key: h.key || '',
        value: String(h.value ?? ''),
        disabled: h.enabled === false,
      }))
    : [];

  const queryArr = Array.isArray(req.queryParams)
    ? req.queryParams.map((q: any) => ({
        key: q.key || '',
        value: String(q.value ?? ''),
        disabled: q.enabled === false,
      }))
    : [];

  let rawUrl = req.url || '';
  if (queryArr.length > 0 && !rawUrl.includes('?')) {
    const active = queryArr.filter((q) => !q.disabled && q.key);
    if (active.length > 0) {
      rawUrl += '?' + active.map((q) => `${encodeURIComponent(q.key)}=${encodeURIComponent(q.value)}`).join('&');
    }
  }

  const postmanAuth = toPostmanAuth(req.auth?.type ? req.auth : { type: 'none' });

  let postmanBody: any = undefined;
  if (req.bodyType && req.bodyType !== 'none' && req.body) {
    const fields = jsonArray(req.body);
    if (req.bodyType === 'form-data') {
      postmanBody = {
        mode: 'formdata',
        formdata: (fields || []).map((x) => ({ key: x.key, type: x.type || 'text', ...(x.type === 'file' ? { src: x.fileName || '' } : { value: x.value ?? '' }), disabled: x.enabled === false })),
      };
    } else if (req.bodyType === 'x-www-form-urlencoded' && fields) {
      postmanBody = { mode: 'urlencoded', urlencoded: fields.map((x) => ({ key: x.key, value: x.value ?? '', type: 'text', disabled: x.enabled === false })) };
    } else if (req.bodyType === 'binary') {
      postmanBody = { mode: 'file', file: {} };
    } else if (req.bodyType === 'x-www-form-urlencoded') {
      const pairs = String(req.body)
        .split('&')
        .filter(Boolean)
        .map((p) => {
          const idx = p.indexOf('=');
          return idx > -1
            ? { key: decodeURIComponent(p.slice(0, idx)), value: decodeURIComponent(p.slice(idx + 1)), type: 'text' }
            : { key: decodeURIComponent(p), value: '', type: 'text' };
        });
      postmanBody = {
        mode: 'urlencoded',
        urlencoded: pairs,
      };
    } else if (req.bodyType === 'graphql') {
      let gqlObj = { query: req.body, variables: '' };
      try {
        const parsed = JSON.parse(req.body);
        gqlObj = {
          query: parsed.query || '',
          variables: typeof parsed.variables === 'object' ? JSON.stringify(parsed.variables, null, 2) : String(parsed.variables || ''),
        };
      } catch {}
      postmanBody = {
        mode: 'graphql',
        graphql: gqlObj,
      };
    } else {
      postmanBody = {
        mode: 'raw',
        raw: req.body,
        options: req.bodyType === 'json' ? { raw: { language: 'json' } } : undefined,
      };
    }
  }

  return {
    name: req.name || `${method} ${rawUrl}`,
    event: toPostmanEvents(req),
    request: {
      method,
      header: headersArr,
      auth: postmanAuth,
      body: postmanBody,
      url: {
        raw: rawUrl,
        query: queryArr.length > 0 ? queryArr : undefined,
      },
    },
    response: [],
  };
}

/**
 * Export collection to Postman Collection v2.1 JSON string (preserving nested folders).
 */
export function exportToPostmanV21(collection: ExportableCollection): string {
  const folders = collection.folders || [];
  const requests = collection.requests || [];

  const buildFolderTree = (parentId: string | null): any[] => {
    const childFolders = folders
      .filter((f) => (f.parentId || null) === parentId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    const folderItems = childFolders.map((folder) => {
      const subFolders = buildFolderTree(folder.id);
      const folderReqs = requests
        .filter((r) => r.folderId === folder.id)
        .sort((a, b) => (a.order || 0) - (b.order || 0))
        .map(toPostmanRequestItem);

      return {
        name: folder.name,
        auth: toPostmanAuth(folder.auth),
        event: toPostmanEvents(folder),
        item: [...subFolders, ...folderReqs],
      };
    });

    if (parentId === null) {
      const ungroupedReqs = requests
        .filter((r) => !r.folderId || !folders.some((f) => f.id === r.folderId))
        .sort((a, b) => (a.order || 0) - (b.order || 0))
        .map(toPostmanRequestItem);
      return [...folderItems, ...ungroupedReqs];
    }

    return folderItems;
  };

  const postmanDoc = {
    info: {
      _postman_id: collection.id || undefined,
      name: collection.name || 'APIForge Exported Collection',
      description: collection.description || 'Exported from APIForge Studio',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    auth: toPostmanAuth(collection.auth),
    event: toPostmanEvents(collection),
    item: buildFolderTree(null),
  };

  return JSON.stringify(postmanDoc, null, 2);
}

function inferOpenApiSchema(sample: any): any {
  if (sample === null || sample === undefined) return { type: 'string', nullable: true };
  if (Array.isArray(sample)) {
    return {
      type: 'array',
      items: sample.length > 0 ? inferOpenApiSchema(sample[0]) : { type: 'string' },
    };
  }
  if (typeof sample === 'object') {
    const properties: Record<string, any> = {};
    Object.entries(sample).forEach(([k, v]) => {
      properties[k] = inferOpenApiSchema(v);
    });
    return { type: 'object', properties };
  }
  if (typeof sample === 'number') {
    return Number.isInteger(sample) ? { type: 'integer', example: sample } : { type: 'number', example: sample };
  }
  if (typeof sample === 'boolean') {
    return { type: 'boolean', example: sample };
  }
  return { type: 'string', example: String(sample) };
}

/**
 * Export collection to OpenAPI 3.0.3 (JSON or YAML).
 */
export function exportToOpenApi30(
  collection: ExportableCollection,
  format: 'json' | 'yaml' = 'yaml'
): string {
  const folders = collection.folders || [];
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const requests = (collection.requests || []).map((r) => publicRequest(r));

  const serversSet = new Set<string>();
  const paths: Record<string, Record<string, any>> = {};

  requests.forEach((req) => {
    const raw = (req.url || '/').trim();
    let pathPart = raw;

    const protoMatch = raw.match(/^(https?:\/\/[^/?#]+)(\/[^?#]*)?/i);
    if (protoMatch) {
      serversSet.add(protoMatch[1]);
      pathPart = protoMatch[2] || '/';
    } else if (raw.startsWith('{{')) {
      const slashIdx = raw.indexOf('/');
      if (slashIdx > -1) {
        serversSet.add(raw.slice(0, slashIdx));
        pathPart = raw.slice(slashIdx).split('?')[0] || '/';
      }
    } else {
      pathPart = raw.split('?')[0] || '/';
    }

    if (!pathPart.startsWith('/')) pathPart = `/${pathPart}`;
    // Normalize :param to {param}
    const normalizedPath = pathPart.replace(/\/:([a-zA-Z0-9_]+)/g, '/{$1}');

    if (!paths[normalizedPath]) paths[normalizedPath] = {};
    const methodLower = (req.method || 'GET').toLowerCase();

    const parameters: any[] = [];
    // Path parameters
    const pathParamMatches = normalizedPath.match(/\{([a-zA-Z0-9_]+)\}/g) || [];
    pathParamMatches.forEach((m) => {
      const pName = m.slice(1, -1);
      parameters.push({
        name: pName,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      });
    });

    // Query parameters
    if (Array.isArray(req.queryParams)) {
      req.queryParams
        .filter((q: any) => q && q.enabled !== false && q.key)
        .forEach((q: any) => {
          parameters.push({
            name: q.key,
            in: 'query',
            required: false,
            schema: { type: 'string', example: q.value ?? '' },
          });
        });
    }

    // Custom Headers (skip standard Authorization / Content-Type)
    if (Array.isArray(req.headers)) {
      req.headers
        .filter(
          (h: any) =>
            h &&
            h.enabled !== false &&
            h.key &&
            !['authorization', 'content-type', 'accept', 'user-agent'].includes(h.key.toLowerCase())
        )
        .forEach((h: any) => {
          parameters.push({
            name: h.key,
            in: 'header',
            required: false,
            schema: { type: 'string', example: h.value ?? '' },
          });
        });
    }

    let requestBody: any = undefined;
    if (!['get', 'head'].includes(methodLower) && req.bodyType !== 'none' && req.body) {
      let schema: any = { type: 'string', example: req.body };
      let contentType = 'text/plain';
      if (req.bodyType === 'json') {
        contentType = 'application/json';
        try {
          schema = inferOpenApiSchema(JSON.parse(req.body));
        } catch {
          schema = { type: 'object' };
        }
      } else if (req.bodyType === 'x-www-form-urlencoded') {
        contentType = 'application/x-www-form-urlencoded';
        schema = { type: 'object' };
      }
      requestBody = {
        required: true,
        content: {
          [contentType]: { schema },
        },
      };
    }

    const tag = req.folderId && folderMap.has(req.folderId) ? folderMap.get(req.folderId)! : 'General';

    paths[normalizedPath][methodLower] = {
      summary: req.name || `${req.method} ${normalizedPath}`,
      tags: [tag],
      parameters: parameters.length > 0 ? parameters : undefined,
      requestBody,
      responses: {
        '200': {
          description: 'Successful response',
        },
      },
    };
  });

  const servers =
    serversSet.size > 0
      ? Array.from(serversSet).map((url) => ({ url }))
      : [{ url: 'https://api.example.com' }];

  const spec = {
    openapi: '3.0.3',
    info: {
      title: collection.name || 'APIForge Specification',
      description: collection.description || 'Generated by APIForge Enterprise Studio',
      version: '1.0.0',
    },
    servers,
    paths,
  };

  if (format === 'yaml') {
    return yaml.dump(spec, { noRefs: true, lineWidth: 120 });
  }
  return JSON.stringify(spec, null, 2);
}

/**
 * Export collection as an executable multi-cURL shell script (.sh).
 */
export function exportToCurlScript(collection: ExportableCollection): string {
  const folders = collection.folders || [];
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const requests = collection.requests || [];

  const blocks: string[] = [
    `#!/usr/bin/env bash`,
    `# ==============================================================================`,
    `# Collection: ${collection.name || 'APIForge Collection'}`,
    `# Generated:  ${new Date().toISOString()}`,
    `# Endpoints:  ${requests.length}`,
    `# ==============================================================================`,
    ``,
  ];

  requests.forEach((req, idx) => {
    const auth = effectiveAuth(req.auth, collection, req.folderId);
    const folderLabel = req.folderId && folderMap.has(req.folderId) ? `[${folderMap.get(req.folderId)}] ` : '';
    blocks.push(`# ${idx + 1}. ${folderLabel}${req.name || req.url}`);
    blocks.push(
      buildCurlFromRequest({
        method: req.method,
        url: req.url,
        headers: req.headers,
        queryParams: req.queryParams,
        bodyType: req.bodyType,
        body: req.body,
        auth,
      })
    );
    blocks.push('');
  });

  return blocks.join('\n');
}

/**
 * Export collection in native APIForge JSON format for 100% lossless backup/restore.
 */
export function exportToApiForgeJson(collection: ExportableCollection): string {
  return JSON.stringify(
    {
      apiforgeVersion: '2.0',
      exportedAt: new Date().toISOString(),
      collection: {
        name: collection.name,
        description: collection.description || '',
        tags: collection.tags || [],
        auth: collection.auth || {},
        preScript: collection.preScript || '',
        postScript: collection.postScript || '',
        folders: (collection.folders || []).map((f) => ({
          id: f.id,
          parentId: f.parentId || null,
          name: f.name,
          order: f.order || 0,
          auth: f.auth || {},
          preScript: f.preScript || '',
          postScript: f.postScript || '',
        })),
        requests: (collection.requests || []).map((r, idx) => ({
          folderId: r.folderId || null,
          name: r.name,
          method: r.method,
          url: r.url,
          headers: r.headers || [],
          queryParams: r.queryParams || [],
          bodyType: r.bodyType || 'none',
          body: r.body || '',
          auth: r.auth || { type: 'none' },
          preScript: r.preScript || '',
          postScript: r.postScript || '',
          assertions: r.assertions || [],
          settings: r.settings || {},
          order: r.order ?? idx,
        })),
      },
    },
    null,
    2
  );
}

