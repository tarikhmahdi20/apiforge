import yaml from 'js-yaml';
import { prisma } from './prisma';
import { parseMultipleCurls } from './curl-parser';
import { effectiveAuth } from './inheritance';
import { advancedAuthFromPostman, looksLikeHttpFile, planFromHar, planFromHttpFile, planFromInsomnia } from './importers';

export type ImportFormat = 'auto' | 'postman' | 'openapi' | 'curl' | 'apiforge' | 'har' | 'insomnia' | 'http';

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
  auth?: any;
  preScript?: string;
  postScript?: string;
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
  settings?: any;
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
  /** Auth and scripts of the collection itself, inherited by its requests. */
  auth?: any;
  preScript?: string;
  postScript?: string;
  /** Anything that could not be carried over, for the user to review. */
  warnings?: string[];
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
    if (Array.isArray(asObject.log?.entries)) return 'har';
    if (asObject._type === 'export' || String(asObject.type || '').startsWith('collection.insomnia.rest')) return 'insomnia';
    if (asObject.info || Array.isArray(asObject.item)) {
      return 'postman';
    }
  }

  if (looksLikeHttpFile(asString)) return 'http';

  if (/curl(?:\.exe)?\s+/i.test(asString) || /^https?:\/\//i.test(asString.trim())) {
    return 'curl';
  }

  throw new Error(
    'Unable to recognize collection format. Supported formats: Postman Collection v2.0/v2.1 (JSON), OpenAPI 3.x / Swagger 2.0 (JSON or YAML), Insomnia v4, HAR, .http files, cURL scripts, or APIForge JSON.'
  );
}

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

const DYNAMIC_BUILTIN_VARIABLES = new Set([
  '$uuid',
  '$guid',
  '$timestamp',
  '$isoTimestamp',
  '$isoDate',
  '$epoch',
  '$randomEmail',
  '$randomNumber',
  '$randomInt',
  '$randomBoolean',
  '$randomPhone',
  '$randomString',
  '$randomName',
]);

export function extractAllCollectionVariables(
  rawInput: any,
  requests: ImportedRequestNode[] = [],
  existingVars: Array<{ key: string; value: string }> = []
): Array<{ key: string; value: string }> {
  const varMap = new Map<string, string>();

  // 1. Seed with existing/explicitly extracted variables
  existingVars.forEach((v) => {
    if (v && v.key && String(v.key).trim()) {
      varMap.set(String(v.key).trim(), String(v.value ?? ''));
    }
  });

  // 2. Extract from structured object if available
  if (rawInput && typeof rawInput === 'object') {
    // doc.variable (Postman collection variables)
    if (Array.isArray(rawInput.variable)) {
      rawInput.variable.forEach((v: any) => {
        if (v && v.key && !v.disabled) {
          const k = String(v.key).trim();
          if (!varMap.has(k) || (!varMap.get(k) && v.value !== undefined)) {
            varMap.set(k, String(v.value ?? ''));
          }
        }
      });
    }

    // doc.variables (array or object)
    if (rawInput.variables) {
      if (Array.isArray(rawInput.variables)) {
        rawInput.variables.forEach((v: any) => {
          const k = v?.key || v?.name;
          if (k && !v?.disabled) {
            const keyStr = String(k).trim();
            if (!varMap.has(keyStr) || !varMap.get(keyStr)) {
              varMap.set(keyStr, String(v.value ?? v.defaultValue ?? ''));
            }
          }
        });
      } else if (typeof rawInput.variables === 'object') {
        Object.entries(rawInput.variables).forEach(([k, v]) => {
          if (k && !varMap.has(k.trim())) {
            varMap.set(k.trim(), String(v ?? ''));
          }
        });
      }
    }

    // doc.values (Postman environment / values format)
    if (Array.isArray(rawInput.values)) {
      rawInput.values.forEach((v: any) => {
        if (v && v.key && v.enabled !== false) {
          const k = String(v.key).trim();
          if (!varMap.has(k) || !varMap.get(k)) {
            varMap.set(k, String(v.value ?? ''));
          }
        }
      });
    }

    // Recursive traversal for folder-level variables or url path variables in Postman items
    const inspectItems = (items: any[]) => {
      if (!Array.isArray(items)) return;
      items.forEach((item: any) => {
        if (!item) return;
        if (Array.isArray(item.variable)) {
          item.variable.forEach((v: any) => {
            if (v && v.key && !v.disabled) {
              const k = String(v.key).trim();
              if (!varMap.has(k)) varMap.set(k, String(v.value ?? ''));
            }
          });
        }
        if (Array.isArray(item.request?.url?.variable)) {
          item.request.url.variable.forEach((v: any) => {
            if (v && v.key) {
              const k = String(v.key).trim();
              if (!varMap.has(k) || (!varMap.get(k) && v.value)) {
                varMap.set(k, String(v.value ?? ''));
              }
            }
          });
        }
        if (Array.isArray(item.item)) inspectItems(item.item);
      });
    };
    inspectItems(rawInput.item);

    // OpenAPI servers variables
    if (Array.isArray(rawInput.servers)) {
      rawInput.servers.forEach((srv: any) => {
        if (srv?.variables && typeof srv.variables === 'object') {
          Object.entries(srv.variables).forEach(([vKey, vObj]: [string, any]) => {
            if (vKey && !varMap.has(vKey)) {
              varMap.set(vKey, String(vObj?.default ?? vObj?.enum?.[0] ?? ''));
            }
          });
        }
      });
    }
  }

  // 3. String inspection across entire payload (for scripts & templates)
  const fullText =
    typeof rawInput === 'string'
      ? rawInput
      : typeof rawInput === 'object'
      ? JSON.stringify(rawInput)
      : '';

  // Extract variables assigned in scripts: pm.environment.set('key', 'val')
  const scriptSetRegex =
    /(?:pm\.(?:environment|variables|collectionVariables|globals)\.set|postman\.(?:setEnvironmentVariable|setGlobalVariable))\s*\(\s*['"`]([^'"`]+)['"`](?:\s*,\s*['"`]?([^'"`)\n]*?)['"`]?)?\s*\)/g;
  let sMatch: RegExpExecArray | null;
  while ((sMatch = scriptSetRegex.exec(fullText)) !== null) {
    const k = sMatch[1]?.trim();
    const v = sMatch[2]?.trim() ?? '';
    if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k)) {
      if (!varMap.has(k) || (varMap.get(k) === '' && v !== '')) {
        varMap.set(k, v);
      }
    }
  }

  // Extract variables referenced in scripts: pm.environment.get('key')
  const scriptGetRegex =
    /(?:pm\.(?:environment|variables|collectionVariables|globals)\.get|postman\.(?:getEnvironmentVariable|getGlobalVariable))\s*\(\s*['"`]([^'"`]+)['"`]/g;
  let gMatch: RegExpExecArray | null;
  while ((gMatch = scriptGetRegex.exec(fullText)) !== null) {
    const k = gMatch[1]?.trim();
    if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k) && !varMap.has(k)) {
      varMap.set(k, '');
    }
  }

  // Extract all {{varName}} occurrences from full payload text
  const templateVarRegex = /\{\{\s*([^{}\s]+?)\s*\}\}/g;
  let tMatch: RegExpExecArray | null;
  while ((tMatch = templateVarRegex.exec(fullText)) !== null) {
    const k = tMatch[1]?.trim();
    if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k) && !varMap.has(k)) {
      varMap.set(k, '');
    }
  }

  // 4. Scan all requests specifically for URLs, headers, query params, body, auth & path params
  requests.forEach((req) => {
    // URL path params :param
    const pathParamMatches = req.url.matchAll(/\/:([a-zA-Z0-9_]+)(?=\/|\?|$)/g);
    for (const pm of pathParamMatches) {
      const k = pm[1]?.trim();
      if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k) && !varMap.has(k)) {
        varMap.set(k, '');
      }
    }

    // Headers
    req.headers.forEach((h) => {
      let hm: RegExpExecArray | null;
      const combined = `${h.key} ${h.value}`;
      const re = /\{\{\s*([^{}\s]+?)\s*\}\}/g;
      while ((hm = re.exec(combined)) !== null) {
        const k = hm[1]?.trim();
        if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k) && !varMap.has(k)) {
          varMap.set(k, '');
        }
      }
    });

    // Query Params
    req.queryParams.forEach((qp) => {
      let qm: RegExpExecArray | null;
      const combined = `${qp.key} ${qp.value}`;
      const re = /\{\{\s*([^{}\s]+?)\s*\}\}/g;
      while ((qm = re.exec(combined)) !== null) {
        const k = qm[1]?.trim();
        if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k) && !varMap.has(k)) {
          varMap.set(k, '');
        }
      }
    });

    // Auth
    if (req.auth) {
      const authStr = JSON.stringify(req.auth);
      let am: RegExpExecArray | null;
      const re = /\{\{\s*([^{}\s]+?)\s*\}\}/g;
      while ((am = re.exec(authStr)) !== null) {
        const k = am[1]?.trim();
        if (k && !DYNAMIC_BUILTIN_VARIABLES.has(k) && !varMap.has(k)) {
          varMap.set(k, '');
        }
      }
    }
  });

  // 5. Smart default inference for baseUrl / commonPath if used but empty
  const baseKey = Array.from(varMap.keys()).find((k) => /^(base_?url|baseUrl|url|host)$/i.test(k));
  if (baseKey && !varMap.get(baseKey)) {
    // Find absolute URLs in requests or text
    const realUrls = Array.from(
      fullText.matchAll(/https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?(?:\/[a-zA-Z0-9_.-]+)*/g)
    )
      .map((m) => m[0])
      .filter(
        (u) =>
          !u.includes('schema.getpostman.com') &&
          !u.includes('xmlsoap.org') &&
          !u.includes('w3.org') &&
          !u.includes('postman.co')
      );

    if (realUrls.length > 0) {
      try {
        const parsed = new URL(realUrls[0]);
        varMap.set(baseKey, parsed.origin);

        const pathKey = Array.from(varMap.keys()).find((k) =>
          /^(common_?path|basePath|commonPath)$/i.test(k)
        );
        if (pathKey && !varMap.get(pathKey) && parsed.pathname && parsed.pathname !== '/') {
          const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
          const parts = cleanPath.split('/');
          if (parts.length > 1) {
            varMap.set(pathKey, parts.slice(0, 2).join('/'));
          } else if (parts.length === 1) {
            varMap.set(pathKey, parts[0]);
          }
        }
      } catch {}
    }
  }

  return Array.from(varMap.entries()).map(([key, value]) => ({ key, value }));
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
  return advancedAuthFromPostman(t, authNode[t]) ?? { type: 'none', unsupported: t };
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
            key: safeDecode(pair.slice(0, eq)),
            value: safeDecode(pair.slice(eq + 1)),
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
            key: safeDecode(pair.slice(0, eq)),
            value: safeDecode(pair.slice(eq + 1)),
            enabled: true,
          });
        }
      });
  }

  return { cleanUrl, queryParams };
}

function postmanScripts(events: any): { preScript: string; postScript: string } {
  const scripts = { preScript: '', postScript: '' };
  for (const ev of Array.isArray(events) ? events : []) {
    const exec = ev?.script?.exec;
    const code = Array.isArray(exec) ? exec.join('\n') : typeof exec === 'string' ? exec : '';
    if (ev?.listen === 'prerequest' && code.trim()) scripts.preScript = code;
    if (ev?.listen === 'test' && code.trim()) scripts.postScript = code;
  }
  return scripts;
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

  const warnings: string[] = [];
  const parentAuth = (label: string, node: any) => {
    if (!node) return {};
    const auth = parsePostmanAuth(node);
    if (!auth.unsupported) return auth;
    warnings.push(`"${label}": ${auth.unsupported} authentication was not imported.`);
    return { type: 'none' };
  };
  let folderSeq = 0;
  let reqSeq = 0;

  const traverseItems = (items: any[], parentTempId: string | null) => {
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
          auth: parentAuth(item.name, item.auth),
          ...postmanScripts(item.event),
        });
        traverseItems(item.item, tempId);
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
            bodyType = 'form-data';
            const fields = reqObj.body.formdata.filter((f: any) => f && f.key);
            if (fields.some((f: any) => f.type === 'file')) {
              warnings.push(`"${item.name}": choose the file for its form-data field again.`);
            }
            body = JSON.stringify(
              fields.map((f: any) =>
                f.type === 'file'
                  ? { key: String(f.key), type: 'file', fileName: String([f.src].flat()[0] || 'file').split(/[\\/]/).pop(), enabled: !f.disabled }
                  : { key: String(f.key), value: String(f.value ?? ''), type: 'text', enabled: !f.disabled }
              )
            );
          } else if (mode === 'file') {
            warnings.push(`"${item.name}": the binary file body was not imported.`);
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

        const { preScript, postScript } = postmanScripts(item.event);

        // Postman leaves "auth" out when a request inherits it.
        let itemAuth = reqObj.auth ? parsePostmanAuth(reqObj.auth) : { type: 'inherit' };
        if (itemAuth.unsupported) {
          warnings.push(`"${item.name}": ${itemAuth.unsupported} authentication was not imported.`);
          itemAuth = { type: 'none' };
        }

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

  traverseItems(doc?.item || [], null);

  return {
    detectedFormat: 'postman',
    name: collectionName,
    description,
    tags: ['postman'],
    folders,
    requests,
    variables,
    auth: parentAuth(collectionName, doc?.auth),
    ...postmanScripts(doc?.event),
    warnings,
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

function resolveRef(node: any, root: any): any {
  if (typeof node?.$ref !== 'string') return node;
  return node.$ref.replace(/^#\//, '').split('/').reduce((o: any, k: string) => o?.[k], root);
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

      combinedParams.forEach((rawParam: any) => {
        const param = resolveRef(rawParam, spec);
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
      const requestBody = resolveRef(op.requestBody, spec);
      if (requestBody?.content) {
        const jsonMedia = requestBody.content['application/json'];
        const formType = ['multipart/form-data', 'application/x-www-form-urlencoded'].find((t) => requestBody.content[t]);
        if (!jsonMedia && formType) {
          const sample = resolveOpenApiSchemaSample(requestBody.content[formType].schema, spec);
          const fields = Object.entries(sample || {}).map(([key, v]) => ({ key, value: typeof v === 'string' ? v : JSON.stringify(v), type: 'text', enabled: true }));
          bodyType = formType === 'multipart/form-data' ? 'form-data' : 'x-www-form-urlencoded';
          body = JSON.stringify(fields);
        } else if (!jsonMedia) {
          const [type, media] = Object.entries<any>(requestBody.content)[0] || [];
          bodyType = /json/.test(type || '') ? 'json' : /xml/.test(type || '') ? 'xml' : 'raw';
          const sample = media?.example ?? resolveOpenApiSchemaSample(media?.schema, spec);
          body = typeof sample === 'string' ? sample : bodyType === 'xml' ? '' : JSON.stringify(sample, null, 2);
          if (type) headers.push({ key: 'Content-Type', value: type, enabled: true });
        }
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
    auth: f.auth,
    preScript: f.preScript,
    postScript: f.postScript,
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
    settings: r.settings && typeof r.settings === 'object' ? r.settings : {},
    order: r.order ?? idx + 1,
  }));

  return {
    detectedFormat: 'apiforge',
    name: col.name || 'Imported APIForge Collection',
    description: col.description || 'Imported APIForge native collection',
    tags: Array.isArray(col.tags) ? col.tags : ['apiforge'],
    folders,
    requests,
    auth: col.auth,
    preScript: col.preScript,
    postScript: col.postScript,
    variables: (Array.isArray(doc.variables) ? doc.variables : []).filter((v: any) => v?.key).map((v: any) => ({ key: String(v.key), value: String(v.value ?? '') })),
  };
}

export function buildImportPlan(
  data: any,
  format: ImportFormat = 'auto'
): NormalizedImportPlan {
  const { asString, asObject } = parseInputPayload(data);
  const detected = detectImportFormat(asString, asObject, format);

  let plan: NormalizedImportPlan;
  if (detected === 'postman') {
    if (!asObject) throw new Error('Invalid Postman JSON payload.');
    plan = buildPlanFromPostman(asObject);
  } else if (detected === 'openapi') {
    if (!asObject) throw new Error('Invalid OpenAPI JSON/YAML document.');
    plan = buildPlanFromOpenApi(asObject);
  } else if (detected === 'apiforge') {
    if (!asObject) throw new Error('Invalid APIForge JSON payload.');
    plan = buildPlanFromApiForgeJson(asObject);
  } else if (detected === 'har') {
    plan = planFromHar(asObject);
  } else if (detected === 'insomnia') {
    plan = planFromInsomnia(asObject);
  } else if (detected === 'http') {
    plan = planFromHttpFile(asString);
  } else {
    plan = buildPlanFromCurlScript(asString);
  }

  // Universally scan, extract and enrich plan.variables with all variables used across requests or defined in payload
  const enrichedVars = extractAllCollectionVariables(asObject || asString, plan.requests, plan.variables);
  plan.variables = enrichedVars;

  return plan;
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
    // The target keeps its own settings, so inherited auth is copied onto the imported requests instead.
    plan.requests = plan.requests.map((r) => ({ ...r, auth: effectiveAuth(r.auth, { auth: plan.auth, folders: plan.folders.map((f) => ({ ...f, id: f.tempId, parentId: f.parentTempId })) }, r.folderTempId) }));
    if (plan.preScript?.trim() || plan.postScript?.trim()) {
      plan.warnings = [...(plan.warnings ?? []), 'Collection-level scripts were not imported, because the requests were added to an existing collection.'];
    }
  } else {
    const created = await prisma.collection.create({
      data: {
        workspaceId,
        name: options.collectionNameOverride?.trim() || plan.name,
        description: plan.description,
        tags: plan.tags,
        auth: plan.auth ?? {},
        preScript: plan.preScript ?? '',
        postScript: plan.postScript ?? '',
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
            auth: folderNode.auth ?? {},
            preScript: folderNode.preScript ?? '',
            postScript: folderNode.postScript ?? '',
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
          auth: orphan.auth ?? {},
          preScript: orphan.preScript ?? '',
          postScript: orphan.postScript ?? '',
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
        settings: req.settings ?? {},
        order: existingReqCount + (req.order ?? idx + 1),
      })),
    });
  }

  // Optionally create or update an Environment if the imported collection included or used variables
  let createdEnvironmentId: string | null = null;
  if (options.createEnvironmentFromVariables !== false && plan.variables.length > 0) {
    const baseEnvName = `${options.collectionNameOverride?.trim() || plan.name} Env`;

    if (!options.targetCollectionId) {
      // 1. New Collection Import:
      // Check if an environment with this name already exists in this workspace
      let env = await prisma.environment.findFirst({
        where: { workspaceId, name: baseEnvName },
        include: { variables: true },
      });

      if (!env) {
        // Check if there is already an existing default environment in this workspace
        const hasDefault = await prisma.environment.findFirst({
          where: { workspaceId, isDefault: true },
        });

        env = await prisma.environment.create({
          data: {
            workspaceId,
            name: baseEnvName,
            isProduction: false,
            isDefault: !hasDefault,
            variables: {
              create: plan.variables.map((v) => ({
                key: v.key,
                value: v.value,
                isSecret: /token|secret|password|apikey|key|auth|bearer|hash/i.test(v.key),
                enabled: true,
              })),
            },
          },
          include: { variables: true },
        });
      } else {
        // Merge missing variables into existing environment
        const existingKeys = new Set(env.variables.map((v) => v.key));
        const varsToCreate = plan.variables.filter((v) => !existingKeys.has(v.key));

        if (varsToCreate.length > 0) {
          await prisma.environmentVariable.createMany({
            data: varsToCreate.map((v) => ({
              environmentId: env!.id,
              key: v.key,
              value: v.value,
              isSecret: /token|secret|password|apikey|key|auth|bearer|hash/i.test(v.key),
              enabled: true,
            })),
          });
        }

        // Fill in existing variables that had empty values if new import has non-empty values
        for (const newVar of plan.variables) {
          if (newVar.value) {
            const existingVar = env.variables.find((ev) => ev.key === newVar.key);
            if (existingVar && !existingVar.value) {
              await prisma.environmentVariable.update({
                where: { id: existingVar.id },
                data: { value: newVar.value },
              });
            }
          }
        }
      }
      createdEnvironmentId = env.id;
    } else {
      // 2. Appending into an existing collection:
      const targetCol = await prisma.collection.findUnique({
        where: { id: options.targetCollectionId },
      });
      const targetEnvName = targetCol ? `${targetCol.name} Env` : baseEnvName;

      let env = await prisma.environment.findFirst({
        where: {
          workspaceId,
          OR: [{ name: targetEnvName }, { isDefault: true }],
        },
        include: { variables: true },
      });

      if (!env) {
        env = await prisma.environment.create({
          data: {
            workspaceId,
            name: targetEnvName,
            isProduction: false,
            isDefault: false,
            variables: {
              create: plan.variables.map((v) => ({
                key: v.key,
                value: v.value,
                isSecret: /token|secret|password|apikey|key|auth|bearer|hash/i.test(v.key),
                enabled: true,
              })),
            },
          },
          include: { variables: true },
        });
      } else {
        const existingKeys = new Set(env.variables.map((v) => v.key));
        const varsToCreate = plan.variables.filter((v) => !existingKeys.has(v.key));
        if (varsToCreate.length > 0) {
          await prisma.environmentVariable.createMany({
            data: varsToCreate.map((v) => ({
              environmentId: env!.id,
              key: v.key,
              value: v.value,
              isSecret: /token|secret|password|apikey|key|auth|bearer|hash/i.test(v.key),
              enabled: true,
            })),
          });
        }
        for (const newVar of plan.variables) {
          if (newVar.value) {
            const existingVar = env.variables.find((ev) => ev.key === newVar.key);
            if (existingVar && !existingVar.value) {
              await prisma.environmentVariable.update({
                where: { id: existingVar.id },
                data: { value: newVar.value },
              });
            }
          }
        }
      }
      createdEnvironmentId = env.id;
    }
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
    variablesCount: plan.variables.length,
    warnings: plan.warnings ?? [],
  };
}

