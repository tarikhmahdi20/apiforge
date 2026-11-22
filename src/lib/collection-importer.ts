import yaml from 'js-yaml';
import { prisma } from './prisma';
import { parseMultipleCurls } from './curl-parser';

export type ImportFormat = 'auto' | 'postman' | 'openapi' | 'curl' | 'apiforge';

export interface ImportCollectionOptions {
  data: any; // Raw string (JSON / YAML / cURL) or parsed JSON object
  format?: ImportFormat;
  workspaceId?: string;
  targetCollectionId?: string | null;
  targetFolderId?: string | null;
  collectionNameOverride?: string;
  createEnvironmentFromVariables?: boolean;
}

export interface ImportedFolderNode {
  tempId: string;
  parentTempId: string | null;
  name: string;
  order: number;
}

export interface ImportedRequestNode {
  folderTempId: string | null;
  name: string;
  method: string;
  url: string;
  headers: Array<{ key: string; value: string; enabled: boolean }>;
  queryParams: Array<{ key: string; value: string; enabled: boolean }>;
  bodyType: string;
  body: string;
  auth: any;
  preScript: string;
  postScript: string;
  assertions: any[];
  order: number;
}

export interface NormalizedImportPlan {
  detectedFormat: Exclude<ImportFormat, 'auto'>;
  name: string;
  description: string;
  tags: string[];
  folders: ImportedFolderNode[];
  requests: ImportedRequestNode[];
  variables: Array<{ key: string; value: string }>;
}

function parseInputPayload(raw: any): { asString: string; asObject: any | null } {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    // Try JSON first
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return { asString: trimmed, asObject: JSON.parse(trimmed) };
      } catch {}
    }
    // Check if it looks like cURL before YAML (since `curl ...` can parse as a YAML string)
    if (/^(?:#[^\n]*\n\s*)*curl(?:\.exe)?\s+/im.test(trimmed)) {
      return { asString: trimmed, asObject: null };
    }
    // Try YAML
    try {
      const yObj = yaml.load(trimmed);
      if (yObj && typeof yObj === 'object') {
        return { asString: trimmed, asObject: yObj };
      }
    } catch {}
    return { asString: trimmed, asObject: null };
  }
  if (raw && typeof raw === 'object') {
    return { asString: JSON.stringify(raw), asObject: raw };
  }
  return { asString: String(raw ?? ''), asObject: null };
}

function detectImportFormat(asString: string, asObject: any | null, requested?: ImportFormat): Exclude<ImportFormat, 'auto'> {
  if (requested && requested !== 'auto') return requested;

  if (asObject && typeof asObject === 'object') {
    if (asObject.apiforgeVersion || (asObject.collection && Array.isArray(asObject.collection.requests))) {
      return 'apiforge';
    }
    if (Array.isArray(asObject.requests) && asObject.name && !asObject.item && !asObject.paths) {
      return 'apiforge';
    }
    if (asObject.openapi || asObject.swagger || asObject.paths) {
      return 'openapi';
    }
    if (asObject.info || Array.isArray(asObject.item)) {
      return 'postman';
    }
  }

  if (/curl(?:\.exe)?\s+/i.test(asString) || /^https?:\/\//i.test(asString.trim())) {
    return 'curl';
  }

  throw new Error(
    'Unable to recognize collection format. Supported formats: Postman Collection v2.0/v2.1 (JSON), OpenAPI 3.x / Swagger 2.0 (JSON or YAML), Multi-cURL Script, or APIForge JSON.'
  );
}

function parsePostmanAuth(authNode: any): any {
  if (!authNode || typeof authNode !== 'object' || !authNode.type || authNode.type === 'noauth') {
    return { type: 'none' };
  }
  const t = String(authNode.type).toLowerCase();
  if (t === 'bearer') {
    const arr = Array.isArray(authNode.bearer) ? authNode.bearer : [];
    const tokenItem = arr.find((x: any) => x.key === 'token') || arr[0];
    const token = typeof authNode.bearer === 'object' && !Array.isArray(authNode.bearer)
      ? authNode.bearer.token
      : tokenItem?.value || '';
    return { type: 'bearer', token: String(token ?? '') };
  }
  if (t === 'basic') {
    const arr = Array.isArray(authNode.basic) ? authNode.basic : [];
    const u = arr.find((x: any) => x.key === 'username')?.value || authNode.basic?.username || '';
    const p = arr.find((x: any) => x.key === 'password')?.value || authNode.basic?.password || '';
    return { type: 'basic', username: String(u), password: String(p) };
  }
  if (t === 'apikey') {
    const arr = Array.isArray(authNode.apikey) ? authNode.apikey : [];
    const k = arr.find((x: any) => x.key === 'key')?.value || '';
    const v = arr.find((x: any) => x.key === 'value')?.value || '';
    const loc = arr.find((x: any) => x.key === 'in')?.value || 'header';
    return { type: 'apiKey', key: String(k), value: String(v), in: loc === 'query' ? 'query' : 'header' };
  }
  return { type: 'none' };
}

function parsePostmanUrl(urlField: any): {
  cleanUrl: string;
  queryParams: Array<{ key: string; value: string; enabled: boolean }>;
} {
  const queryParams: Array<{ key: string; value: string; enabled: boolean }> = [];

  if (!urlField) return { cleanUrl: '', queryParams };

  if (typeof urlField === 'string') {
    const qIdx = urlField.indexOf('?');
    if (qIdx > -1) {
      const base = urlField.slice(0, qIdx);
      const qStr = urlField.slice(qIdx + 1);
      qStr.split('&').filter(Boolean).forEach((pair) => {
        const eq = pair.indexOf('=');
        if (eq > -1) {
          queryParams.push({
            key: decodeURIComponent(pair.slice(0, eq)),
            value: decodeURIComponent(pair.slice(eq + 1)),
            enabled: true,
          });
        }
      });
      return { cleanUrl: base, queryParams };
    }
    return { cleanUrl: urlField, queryParams };
  }

  let rawUrl = '';
  if (typeof urlField.raw === 'string' && urlField.raw.trim() !== '') {
    rawUrl = urlField.raw.trim();
  } else {
    const protocol = urlField.protocol ? `${urlField.protocol}://` : '';
    const host = Array.isArray(urlField.host) ? urlField.host.join('.') : String(urlField.host || '');
    const port = urlField.port ? `:${urlField.port}` : '';
    const path = Array.isArray(urlField.path) ? '/' + urlField.path.join('/') : String(urlField.path || '');
    rawUrl = `${protocol}${host}${port}${path}`;
  }

  if (Array.isArray(urlField.query)) {
    urlField.query.forEach((q: any) => {
      if (q && q.key) {
        queryParams.push({
          key: String(q.key),
          value: String(q.value ?? ''),
          enabled: !q.disabled,
        });
      }
    });
  }

  const qIdx = rawUrl.indexOf('?');
  const cleanUrl = qIdx > -1 ? rawUrl.slice(0, qIdx) : rawUrl;
  if (qIdx > -1 && queryParams.length === 0) {
    rawUrl
      .slice(qIdx + 1)
      .split('&')
      .filter(Boolean)
      .forEach((pair) => {
        const eq = pair.indexOf('=');
        if (eq > -1) {
          queryParams.push({
            key: decodeURIComponent(pair.slice(0, eq)),
            value: decodeURIComponent(pair.slice(eq + 1)),
            enabled: true,
          });
        }
      });
  }

  return { cleanUrl, queryParams };
}

function buildPlanFromPostman(doc: any): NormalizedImportPlan {
  const collectionName = doc?.info?.name || doc?.name || 'Imported Postman Collection';
  const description = typeof doc?.info?.description === 'string'
    ? doc.info.description
    : doc?.info?.description?.content || 'Imported from Postman Collection';

  const folders: ImportedFolderNode[] = [];
  const requests: ImportedRequestNode[] = [];
  const variables: Array<{ key: string; value: string }> = [];

  if (Array.isArray(doc?.variable)) {
    doc.variable.forEach((v: any) => {
      if (v && v.key && !v.disabled) {
        variables.push({ key: String(v.key), value: String(v.value ?? '') });
      }
    });
  }

  const rootAuth = parsePostmanAuth(doc?.auth);
  let folderSeq = 0;
  let reqSeq = 0;

  const traverseItems = (items: any[], parentTempId: string | null, inheritedAuth: any) => {
    if (!Array.isArray(items)) return;

    items.forEach((item) => {
      if (!item) return;

      // Folder node (has nested `item` array and no `request`)
      if (Array.isArray(item.item) && !item.request) {
        const tempId = `folder_${++folderSeq}`;
        folders.push({
          tempId,
          parentTempId,
          name: item.name || `Folder ${folderSeq}`,
          order: folderSeq,
        });
        const folderAuth = item.auth ? parsePostmanAuth(item.auth) : inheritedAuth;
        traverseItems(item.item, tempId, folderAuth);
        return;
      }

      // Request node
      if (item.request) {
        const reqObj = typeof item.request === 'string' ? { url: item.request, method: 'GET' } : item.request;
        const method = String(reqObj.method || 'GET').toUpperCase();
        const { cleanUrl, queryParams } = parsePostmanUrl(reqObj.url);

        const headers: Array<{ key: string; value: string; enabled: boolean }> = [];
        if (Array.isArray(reqObj.header)) {
          reqObj.header.forEach((h: any) => {
            if (h && h.key) {
              headers.push({
                key: String(h.key),
                value: String(h.value ?? ''),
                enabled: !h.disabled,
              });
            }
          });
        }

        let bodyType = 'none';
        let body = '';
        if (reqObj.body) {
          const mode = reqObj.body.mode;
          if (mode === 'raw' && reqObj.body.raw) {
            body = String(reqObj.body.raw);
            const lang = reqObj.body.options?.raw?.language;
            if (lang === 'json') {
              bodyType = 'json';
            } else {
              try {
                JSON.parse(body);
                bodyType = 'json';
              } catch {
                bodyType = 'raw';
              }
            }
          } else if (mode === 'urlencoded' && Array.isArray(reqObj.body.urlencoded)) {
            bodyType = 'x-www-form-urlencoded';
            body = reqObj.body.urlencoded
              .filter((u: any) => u && !u.disabled && u.key)
              .map((u: any) => `${encodeURIComponent(u.key)}=${encodeURIComponent(u.value ?? '')}`)
              .join('&');
          } else if (mode === 'formdata' && Array.isArray(reqObj.body.formdata)) {
            bodyType = 'json';
            const fdObj: Record<string, string> = {};
            reqObj.body.formdata
              .filter((f: any) => f && !f.disabled && f.key)
              .forEach((f: any) => {
                fdObj[f.key] = String(f.value ?? f.src ?? '');
              });
            body = JSON.stringify(fdObj, null, 2);
          } else if (mode === 'graphql' && reqObj.body.graphql) {
            bodyType = 'graphql';
            let varsObj: any = {};
            if (reqObj.body.graphql.variables) {
              try {
                varsObj =
                  typeof reqObj.body.graphql.variables === 'string'
                    ? JSON.parse(reqObj.body.graphql.variables)
                    : reqObj.body.graphql.variables;
              } catch {
                varsObj = reqObj.body.graphql.variables;
              }
            }
            body = JSON.stringify(
              {
                query: reqObj.body.graphql.query || '',
                variables: varsObj,
              },
              null,
              2
            );
          }
        }

        let preScript = '';
        let postScript = '';
        if (Array.isArray(item.event)) {
          item.event.forEach((ev: any) => {
            const code = Array.isArray(ev?.script?.exec)
              ? ev.script.exec.join('\n')
              : typeof ev?.script?.exec === 'string'
              ? ev.script.exec
              : '';
            if (ev.listen === 'prerequest' && code.trim()) {
              preScript = code;
            } else if (ev.listen === 'test' && code.trim()) {
              postScript = code;
            }
          });
        }

        const itemAuth = reqObj.auth ? parsePostmanAuth(reqObj.auth) : inheritedAuth || { type: 'none' };

        requests.push({
          folderTempId: parentTempId,
          name: item.name || cleanUrl || `Endpoint ${reqSeq + 1}`,
          method,
          url: cleanUrl,
          headers,
          queryParams,
          bodyType,
          body,
          auth: itemAuth,
          preScript,
          postScript,
          assertions: [],
          order: ++reqSeq,
        });
      }
    });
  };

  traverseItems(doc?.item || [], null, rootAuth);

  return {
    detectedFormat: 'postman',
    name: collectionName,
    description,
    tags: ['postman'],
    folders,
    requests,
    variables,
  };
}

function resolveOpenApiSchemaSample(schema: any, rootSpec: any, visited = new Set<string>(), depth = 0): any {
  if (!schema || depth > 6) return {};

  if (schema.$ref && typeof schema.$ref === 'string') {
    const refPath = schema.$ref;
    if (visited.has(refPath)) return {};
    visited.add(refPath);
    const parts = refPath.replace(/^#\//, '').split('/');
    let resolved: any = rootSpec;
    for (const p of parts) {
      resolved = resolved?.[p];
    }
    if (resolved) {
      return resolveOpenApiSchemaSample(resolved, rootSpec, visited, depth + 1);
    }
    return {};
  }

  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];

  if (Array.isArray(schema.allOf)) {
    const merged: Record<string, any> = {};
    schema.allOf.forEach((sub: any) => {
      const sample = resolveOpenApiSchemaSample(sub, rootSpec, new Set(visited), depth + 1);
      if (sample && typeof sample === 'object' && !Array.isArray(sample)) {
        Object.assign(merged, sample);
      }
    });
    return merged;
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf[0]) {
    return resolveOpenApiSchemaSample(schema.oneOf[0], rootSpec, visited, depth + 1);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf[0]) {
    return resolveOpenApiSchemaSample(schema.anyOf[0], rootSpec, visited, depth + 1);
  }

  const schemaType = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (schemaType === 'object' || schema.properties) {
    const obj: Record<string, any> = {};
    Object.entries(schema.properties || {}).forEach(([propName, propSchema]: [string, any]) => {
      obj[propName] = resolveOpenApiSchemaSample(propSchema, rootSpec, new Set(visited), depth + 1);
    });
    return obj;
  }

  if (schemaType === 'array') {
    return [resolveOpenApiSchemaSample(schema.items || { type: 'string' }, rootSpec, new Set(visited), depth + 1)];
  }

  if (schemaType === 'integer' || schemaType === 'number') return 1;
  if (schemaType === 'boolean') return true;
  if (schema.format === 'email') return 'user@example.com';
  if (schema.format === 'uuid') return '{{$uuid}}';
  if (schema.format === 'date-time') return '{{$isoTimestamp}}';
  if (schema.format === 'date') return '{{$isoDate}}';
  return 'string';
}

function buildPlanFromOpenApi(spec: any): NormalizedImportPlan {
  const name = spec?.info?.title || 'Imported OpenAPI Specification';
  const description = spec?.info?.description || `OpenAPI ${spec?.openapi || spec?.swagger || '3.0'} Imported Collection`;

  let baseUrl = '{{baseUrl}}';
  const variables: Array<{ key: string; value: string }> = [];

  if (Array.isArray(spec?.servers) && spec.servers[0]?.url) {
    baseUrl = String(spec.servers[0].url).replace(/\/+$/, '');
    variables.push({ key: 'baseUrl', value: baseUrl });
  } else if (spec?.host) {
    const scheme = Array.isArray(spec.schemes) && spec.schemes[0] ? spec.schemes[0] : 'https';
    const basePath = spec.basePath ? String(spec.basePath).replace(/\/+$/, '') : '';
    baseUrl = `${scheme}://${spec.host}${basePath}`;
    variables.push({ key: 'baseUrl', value: baseUrl });
  }

  // Detect global security scheme if present
  let defaultAuth: any = { type: 'none' };
  const secSchemes = spec?.components?.securitySchemes || spec?.securityDefinitions || {};
  const firstScheme: any = Object.values(secSchemes)[0];
  if (firstScheme) {
    if (firstScheme.type === 'http' && firstScheme.scheme === 'bearer') {
      defaultAuth = { type: 'bearer', token: '{{token}}' };
    } else if (firstScheme.type === 'http' && firstScheme.scheme === 'basic') {
      defaultAuth = { type: 'basic', username: '{{username}}', password: '{{password}}' };
    } else if (firstScheme.type === 'apiKey') {
      defaultAuth = {
        type: 'apiKey',
        key: firstScheme.name || 'X-API-Key',
        value: '{{apiKey}}',
        in: firstScheme.in === 'query' ? 'query' : 'header',
      };
    }
  }

  const folders: ImportedFolderNode[] = [];
  const folderByTag = new Map<string, string>();
  const requests: ImportedRequestNode[] = [];

  let folderSeq = 0;
  let reqSeq = 0;
  const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);

  Object.entries(spec?.paths || {}).forEach(([routePath, pathMethods]: [string, any]) => {
    if (!pathMethods || typeof pathMethods !== 'object') return;
    const pathLevelParams = Array.isArray(pathMethods.parameters) ? pathMethods.parameters : [];

    Object.entries(pathMethods).forEach(([methodKey, op]: [string, any]) => {
      if (!httpMethods.has(methodKey.toLowerCase()) || !op || typeof op !== 'object') return;

      const tag = Array.isArray(op.tags) && op.tags[0] ? String(op.tags[0]) : 'General';
      if (!folderByTag.has(tag)) {
        const tempId = `folder_${++folderSeq}`;
        folderByTag.set(tag, tempId);
        folders.push({
          tempId,
          parentTempId: null,
          name: tag,
          order: folderSeq,
        });
      }
      const folderTempId = folderByTag.get(tag)!;

      // Convert {param} into {{param}} for seamless environment variable substitution
      const interpolatedPath = routePath.replace(/\{([a-zA-Z0-9_]+)\}/g, '{{$1}}');
      const fullUrl = `${baseUrl}${interpolatedPath.startsWith('/') ? '' : '/'}${interpolatedPath}`;

      const combinedParams = [...pathLevelParams, ...(Array.isArray(op.parameters) ? op.parameters : [])];
      const queryParams: Array<{ key: string; value: string; enabled: boolean }> = [];
      const headers: Array<{ key: string; value: string; enabled: boolean }> = [
        { key: 'Accept', value: 'application/json', enabled: true },
      ];

      combinedParams.forEach((param: any) => {
        if (!param || !param.name) return;
        const sampleVal =
          param.example ??
          param.schema?.example ??
          param.schema?.default ??
          param.default ??
          `{{${param.name}}}`;
        if (param.in === 'query') {
          queryParams.push({
            key: String(param.name),
            value: String(sampleVal),
            enabled: Boolean(param.required),
          });
        } else if (param.in === 'header') {
          headers.push({
            key: String(param.name),
            value: String(sampleVal),
            enabled: true,
          });
        }
      });

      // Extract requestBody (OpenAPI 3.x) or body parameter (Swagger 2.0)
      let bodyType = 'none';
      let body = '';
      if (op.requestBody?.content) {
        const jsonMedia =
          op.requestBody.content['application/json'] ||
          Object.values(op.requestBody.content)[0];
        if (jsonMedia) {
          bodyType = 'json';
          const sample =
            jsonMedia.example !== undefined
              ? jsonMedia.example
              : resolveOpenApiSchemaSample(jsonMedia.schema, spec);
          body = JSON.stringify(sample, null, 2);
          headers.push({ key: 'Content-Type', value: 'application/json', enabled: true });
        }
      } else {
        const swaggerBodyParam = combinedParams.find((p: any) => p && p.in === 'body' && p.schema);
        if (swaggerBodyParam) {
          bodyType = 'json';
          const sample = resolveOpenApiSchemaSample(swaggerBodyParam.schema, spec);
          body = JSON.stringify(sample, null, 2);
          headers.push({ key: 'Content-Type', value: 'application/json', enabled: true });
        }
      }

      // Expected status code from spec responses
      const responseCodes = Object.keys(op.responses || {});
      const primarySuccess = responseCodes.find((c) => /^2\d\d$/.test(c)) || '200';

      requests.push({
        folderTempId,
        name: op.summary || op.operationId || `${methodKey.toUpperCase()} ${routePath}`,
        method: methodKey.toUpperCase(),
        url: fullUrl,
        headers,
        queryParams,
        bodyType,
        body,
        auth: defaultAuth,
        preScript: '',
        postScript: '',
        assertions: [
          {
            type: 'status',
            operator: 'equals',
            expected: primarySuccess,
          },
        ],
        order: ++reqSeq,
      });
    });
  });

  return {
    detectedFormat: 'openapi',
    name,
    description,
    tags: ['openapi'],
    folders,
    requests,
    variables,
  };
}

function buildPlanFromCurlScript(scriptText: string): NormalizedImportPlan {
  const parsedList = parseMultipleCurls(scriptText);
  if (parsedList.length === 0) {
    throw new Error('No valid cURL commands or URLs were found in the input.');
  }

  const requests: ImportedRequestNode[] = parsedList.map((parsed, idx) => ({
    folderTempId: null,
    name: parsed.name || `${parsed.method} ${parsed.url}`,
    method: parsed.method,
    url: parsed.url,
    headers: parsed.headers.map((h) => ({ key: h.key, value: h.value, enabled: h.enabled })),
    queryParams: parsed.queryParams.map((q) => ({ key: q.key, value: q.value, enabled: q.enabled })),
    bodyType: parsed.bodyType,
    body: parsed.body,
    auth: parsed.auth || { type: 'none' },
    preScript: '',
    postScript: '',
    assertions: [],
    order: idx + 1,
  }));

  const defaultName =
    parsedList.length === 1
      ? `cURL Import — ${requests[0].name}`
      : `cURL Batch Collection (${parsedList.length} Endpoints)`;

  return {
    detectedFormat: 'curl',
    name: defaultName,
    description: `Imported from ${parsedList.length} cURL command(s)`,
    tags: ['curl'],
    folders: [],
    requests,
    variables: [],
  };
}

function buildPlanFromApiForgeJson(doc: any): NormalizedImportPlan {
  const col = doc.collection || doc;
  const rawFolders = Array.isArray(col.folders) ? col.folders : [];
  const rawRequests = Array.isArray(col.requests) ? col.requests : [];

  const folders: ImportedFolderNode[] = rawFolders.map((f: any, idx: number) => ({
    tempId: String(f.id || `folder_${idx + 1}`),
    parentTempId: f.parentId ? String(f.parentId) : null,
    name: f.name || `Folder ${idx + 1}`,
    order: f.order ?? idx + 1,
  }));

  const requests: ImportedRequestNode[] = rawRequests.map((r: any, idx: number) => ({
    folderTempId: r.folderId ? String(r.folderId) : null,
    name: r.name || `${r.method || 'GET'} ${r.url || ''}`,
    method: String(r.method || 'GET').toUpperCase(),
    url: String(r.url || ''),
    headers: Array.isArray(r.headers) ? r.headers : [],
    queryParams: Array.isArray(r.queryParams) ? r.queryParams : [],
    bodyType: r.bodyType || 'none',
    body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? ''),
    auth: r.auth || { type: 'none' },
    preScript: r.preScript || '',
    postScript: r.postScript || '',
    assertions: Array.isArray(r.assertions) ? r.assertions : [],
    order: r.order ?? idx + 1,
  }));

  return {
    detectedFormat: 'apiforge',
    name: col.name || 'Imported APIForge Collection',
    description: col.description || 'Imported APIForge native collection',
    tags: Array.isArray(col.tags) ? col.tags : ['apiforge'],
    folders,
    requests,
    variables: [],
  };
}

export function buildImportPlan(
  data: any,
  format: ImportFormat = 'auto'
): NormalizedImportPlan {
  const { asString, asObject } = parseInputPayload(data);
  const detected = detectImportFormat(asString, asObject, format);

  if (detected === 'postman') {
    if (!asObject) throw new Error('Invalid Postman JSON payload.');
    return buildPlanFromPostman(asObject);
  }
  if (detected === 'openapi') {
    if (!asObject) throw new Error('Invalid OpenAPI JSON/YAML document.');
    return buildPlanFromOpenApi(asObject);
  }
  if (detected === 'apiforge') {
    if (!asObject) throw new Error('Invalid APIForge JSON payload.');
    return buildPlanFromApiForgeJson(asObject);
  }
  return buildPlanFromCurlScript(asString);
}

/**
 * Imports any supported collection format into PostgreSQL — either creating a brand-new
 * Collection or appending folders & endpoints into an existing `targetCollectionId`.
 */
export async function importCollectionIntoDb(options: ImportCollectionOptions) {
  const workspaceId = options.workspaceId || 'default-workspace-id';

  // Ensure workspace exists
  await prisma.workspace.upsert({
    where: { id: workspaceId },
    update: {},
    create: {
      id: workspaceId,
      name: 'Main Workspace',
      description: 'Default workspace for APIForge Studio',
      isDefault: true,
    },
  });

  const plan = buildImportPlan(options.data, options.format || 'auto');

  let targetCollectionId = options.targetCollectionId || null;

  if (targetCollectionId) {
    const existing = await prisma.collection.findUnique({ where: { id: targetCollectionId } });
    if (!existing) {
      throw new Error(`Target collection '${targetCollectionId}' not found.`);
    }
  } else {
    const created = await prisma.collection.create({
      data: {
        workspaceId,
        name: options.collectionNameOverride?.trim() || plan.name,
        description: plan.description,
        tags: plan.tags,
      },
    });
    targetCollectionId = created.id;
  }

  // Persist folders preserving nested parentId hierarchy
  const tempToDbFolderId = new Map<string, string>();
  const remaining = [...plan.folders];
  let safetyCounter = 0;

  while (remaining.length > 0 && safetyCounter < 1000) {
    safetyCounter++;
    let progressed = false;

    for (let i = 0; i < remaining.length; i++) {
      const folderNode = remaining[i];
      if (!folderNode.parentTempId || tempToDbFolderId.has(folderNode.parentTempId)) {
        const dbParentId = folderNode.parentTempId
          ? tempToDbFolderId.get(folderNode.parentTempId)!
          : options.targetFolderId || null;

        const createdFolder = await prisma.collectionFolder.create({
          data: {
            collectionId: targetCollectionId,
            parentId: dbParentId,
            name: folderNode.name,
            order: folderNode.order,
          },
        });
        tempToDbFolderId.set(folderNode.tempId, createdFolder.id);
        remaining.splice(i, 1);
        i--;
        progressed = true;
      }
    }

    if (!progressed && remaining.length > 0) {
      // Fallback if cyclic/orphan parent reference existed in external file
      const orphan = remaining.shift()!;
      const createdFolder = await prisma.collectionFolder.create({
        data: {
          collectionId: targetCollectionId,
          parentId: options.targetFolderId || null,
          name: orphan.name,
          order: orphan.order,
        },
      });
      tempToDbFolderId.set(orphan.tempId, createdFolder.id);
    }
  }

  // Compute starting order offset if appending into an existing collection
  const existingReqCount = await prisma.apiRequest.count({
    where: { collectionId: targetCollectionId },
  });

  // Bulk insert requests
  if (plan.requests.length > 0) {
    await prisma.apiRequest.createMany({
      data: plan.requests.map((req, idx) => ({
        collectionId: targetCollectionId!,
        folderId: req.folderTempId
          ? tempToDbFolderId.get(req.folderTempId) || options.targetFolderId || null
          : options.targetFolderId || null,
        name: req.name,
        method: req.method,
        url: req.url,
        headers: req.headers as any,
        queryParams: req.queryParams as any,
        bodyType: req.bodyType,
        body: req.body,
        auth: req.auth as any,
        preScript: req.preScript,
        postScript: req.postScript,
        assertions: req.assertions as any,
        order: existingReqCount + (req.order ?? idx + 1),
      })),
    });
  }

  // Optionally create an Environment if the imported Postman/OpenAPI spec included variables
  let createdEnvironmentId: string | null = null;
  if (options.createEnvironmentFromVariables !== false && plan.variables.length > 0 && !options.targetCollectionId) {
    const env = await prisma.environment.create({
      data: {
        workspaceId,
        name: `${options.collectionNameOverride?.trim() || plan.name} Env`,
        isProduction: false,
        isDefault: false,
        variables: {
          create: plan.variables.map((v) => ({
            key: v.key,
            value: v.value,
            isSecret: /token|secret|password|apikey|key/i.test(v.key),
            enabled: true,
          })),
        },
      },
    });
    createdEnvironmentId = env.id;
  }

  await prisma.auditLog.create({
    data: {
      workspaceId,
      action: options.targetCollectionId ? 'APPEND_COLLECTION_IMPORT' : 'IMPORT_COLLECTION',
      target: options.collectionNameOverride?.trim() || plan.name,
      details: {
        format: plan.detectedFormat,
        collectionId: targetCollectionId,
        foldersImported: plan.folders.length,
        endpointsImported: plan.requests.length,
        createdEnvironmentId,
      },
    },
  });

  const hydratedCollection = await prisma.collection.findUnique({
    where: { id: targetCollectionId },
    include: {
      folders: { orderBy: { order: 'asc' } },
      requests: { orderBy: { order: 'asc' } },
    },
  });

  return {
    collection: hydratedCollection,
    detectedFormat: plan.detectedFormat,
    importedCount: plan.requests.length,
    foldersCount: plan.folders.length,
    createdEnvironmentId,
  };
}

