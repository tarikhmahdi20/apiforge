import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { compareResponses, compareObjects, DiffItem } from '@/lib/diff-engine';
import { replaceVariables } from '@/lib/variable-replacer';
import { buildCurlFromRequest } from '@/lib/curl-parser';
import { loadEnvironmentVariablesMap } from '@/lib/http-dispatcher';
import axios from 'axios';
import https from 'https';
import http from 'http';

interface CustomHeaderOption {
  key: string;
  value: string;
  enabled?: boolean;
  scope?: 'ALL' | 'LOCAL' | 'BASELINE' | 'TARGET';
}

async function dispatchEndpoint(
  reqObj: any,
  token: string,
  options: {
    isLocal?: boolean;
    role?: 'BASELINE' | 'TARGET';
    envVars?: Record<string, string>;
    customHeaders?: CustomHeaderOption[];
    localHeaders?: Array<{ key: string; value: string; enabled: boolean }>;
    collectionHeaders?: Array<{ key: string; value: string; enabled?: boolean }>;
    collectionParams?: Array<{ key: string; value: string; enabled?: boolean }>;
    endpointOverrides?: Record<string, { headers?: any[]; params?: any[] }>;
    allowSelfSignedSsl?: boolean;
    timeoutMs?: number;
  } = {}
) {
  const vars = options.envVars || {};
  let targetUrl = replaceVariables(reqObj.url || '', vars);

  // Process URL Query & Path Parameters with Collection Customizations
  try {
    const isAbsolute = targetUrl.startsWith('http://') || targetUrl.startsWith('https://');
    const dummyBase = 'http://127.0.0.1:8000';
    const parsed = new URL(
      isAbsolute ? targetUrl : `${dummyBase}${targetUrl.startsWith('/') ? '' : '/'}${targetUrl}`
    );

    if (Array.isArray(reqObj.queryParams)) {
      reqObj.queryParams.forEach((qp: any) => {
        if (qp && qp.enabled !== false && qp.key) {
          const rk = replaceVariables(String(qp.key), vars);
          const rv = replaceVariables(String(qp.value ?? ''), vars);
          if (!parsed.searchParams.has(rk)) {
            parsed.searchParams.set(rk, rv);
          }
        }
      });
    }

    if (Array.isArray(options.collectionParams)) {
      options.collectionParams.forEach((cp: any) => {
        if (!cp || !cp.key || !cp.key.trim()) return;
        const paramKey = replaceVariables(cp.key.trim(), vars);
        const paramVal = replaceVariables(String(cp.value ?? ''), vars);
        if (cp.enabled === false) {
          parsed.searchParams.delete(paramKey);
        } else {
          parsed.searchParams.set(paramKey, paramVal);
        }

        const escapedKey = paramKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pathVarRegex = new RegExp(`(\\{${escapedKey}\\}|:${escapedKey})(?=[/?#]|$)`, 'gi');
        if (pathVarRegex.test(parsed.pathname)) {
          parsed.pathname = parsed.pathname.replace(pathVarRegex, encodeURIComponent(paramVal));
        }
      });
    }

    const epOverride =
      options.endpointOverrides?.[reqObj.id] || options.endpointOverrides?.[reqObj.name];
    if (epOverride?.params && Array.isArray(epOverride.params)) {
      epOverride.params.forEach((ep: any) => {
        if (!ep || !ep.key || !ep.key.trim()) return;
        const pKey = replaceVariables(ep.key.trim(), vars);
        const pVal = replaceVariables(String(ep.value ?? ''), vars);
        if (ep.enabled === false) {
          parsed.searchParams.delete(pKey);
        } else {
          parsed.searchParams.set(pKey, pVal);
        }
      });
    }

    targetUrl = isAbsolute ? parsed.toString() : parsed.pathname + parsed.search;
  } catch {
    // URL parsing fallback
  }

  if (token) {
    try {
      const parsed = new URL(targetUrl);
      let modified = false;
      ['token', 'access_token', 'authToken', 'auth_token', 'jwt'].forEach((param) => {
        if (parsed.searchParams.has(param)) {
          parsed.searchParams.set(param, token);
          modified = true;
        }
      });
      if (modified) {
        targetUrl = parsed.toString();
      } else {
        targetUrl = targetUrl.replace(
          /([?&](?:token|access_token|authToken|auth_token)=)[^&]*/gi,
          `$1${encodeURIComponent(token)}`
        );
      }
    } catch {
      targetUrl = targetUrl.replace(
        /([?&](?:token|access_token|authToken|auth_token)=)[^&]*/gi,
        `$1${encodeURIComponent(token)}`
      );
    }
  }

  const headers: Record<string, string> = {
    'User-Agent': 'APIForge-Comparator/2.0',
    Accept: 'application/json, text/plain, */*',
  };

  if (Array.isArray(reqObj.headers)) {
    reqObj.headers.forEach((h: any) => {
      if (h && h.enabled !== false && h.key) {
        headers[replaceVariables(String(h.key), vars)] = replaceVariables(String(h.value ?? ''), vars);
      }
    });
  }

  // Apply reqObj.auth if present before overrides
  if (reqObj.auth && reqObj.auth.type && reqObj.auth.type !== 'none') {
    if (reqObj.auth.type === 'bearer' && reqObj.auth.token) {
      headers['Authorization'] = `Bearer ${replaceVariables(String(reqObj.auth.token), vars)}`;
    } else if (reqObj.auth.type === 'basic' && reqObj.auth.username !== undefined) {
      const u = replaceVariables(String(reqObj.auth.username || ''), vars);
      const p = replaceVariables(String(reqObj.auth.password || ''), vars);
      headers['Authorization'] = `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
    } else if (reqObj.auth.type === 'apiKey' && reqObj.auth.key) {
      const k = replaceVariables(String(reqObj.auth.key), vars);
      const v = replaceVariables(String(reqObj.auth.value || ''), vars);
      if (reqObj.auth.in === 'query') {
        targetUrl += `${targetUrl.includes('?') ? '&' : '?'}${encodeURIComponent(k)}=${encodeURIComponent(v)}`;
      } else {
        headers[k] = v;
      }
    }
  }

  if (Array.isArray(options.collectionHeaders)) {
    options.collectionHeaders.forEach((ch: any) => {
      if (!ch || !ch.key || !ch.key.trim()) return;
      const key = replaceVariables(ch.key.trim(), vars);
      if (ch.enabled === false) {
        Object.keys(headers).forEach((k) => {
          if (k.toLowerCase() === key.toLowerCase()) delete headers[k];
        });
      } else {
        const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === key.toLowerCase());
        if (existingKey && existingKey !== key) delete headers[existingKey];
        headers[key] = replaceVariables(String(ch.value ?? ''), vars);
      }
    });
  }

  const epOverride =
    options.endpointOverrides?.[reqObj.id] || options.endpointOverrides?.[reqObj.name];
  if (epOverride?.headers && Array.isArray(epOverride.headers)) {
    epOverride.headers.forEach((eh: any) => {
      if (!eh || !eh.key || !eh.key.trim()) return;
      const key = replaceVariables(eh.key.trim(), vars);
      if (eh.enabled === false) {
        Object.keys(headers).forEach((k) => {
          if (k.toLowerCase() === key.toLowerCase()) delete headers[k];
        });
      } else {
        const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === key.toLowerCase());
        if (existingKey && existingKey !== key) delete headers[existingKey];
        headers[key] = replaceVariables(String(eh.value ?? ''), vars);
      }
    });
  }

  const isTargetLocal =
    targetUrl.includes('127.0.0.1') || targetUrl.includes('localhost') || options.isLocal;
  const headersToApply = options.customHeaders || options.localHeaders || [];

  if (Array.isArray(headersToApply) && headersToApply.length > 0) {
    headersToApply.forEach((h: any) => {
      if (!h || !h.enabled || !h.key || !h.key.trim()) return;
      const scope = (h.scope || 'ALL').toUpperCase();
      const shouldApply =
        scope === 'ALL' ||
        scope === 'GLOBAL' ||
        (scope === 'LOCAL' && isTargetLocal) ||
        (scope === 'BASELINE' && options.role === 'BASELINE') ||
        (scope === 'TARGET' && options.role === 'TARGET');

      if (shouldApply) {
        headers[replaceVariables(h.key.trim(), vars)] = replaceVariables(String(h.value ?? ''), vars);
      }
    });
  }

  if (token) {
    const hasTokenInQuery = /[?&](?:token|access_token|authToken|auth_token)=/i.test(targetUrl);
    let hasBearerHeader = false;
    let hasAnyTokenHeader = false;

    Object.keys(headers).forEach((hk) => {
      const lower = hk.toLowerCase();
      if (lower === 'token' || lower === 'access_token' || lower === 'x-auth-token') {
        headers[hk] = token;
        hasAnyTokenHeader = true;
      }
      if (lower === 'authorization') {
        if (headers[hk].toLowerCase().startsWith('bearer ')) {
          headers[hk] = `Bearer ${token}`;
          hasBearerHeader = true;
        } else {
          headers[hk] = token;
        }
      }
    });

    if (!hasBearerHeader && !hasAnyTokenHeader && !hasTokenInQuery) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  let dataPayload: any = undefined;
  if (reqObj.bodyType === 'json' && reqObj.body) {
    dataPayload = replaceVariables(String(reqObj.body), vars);
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
  } else if (reqObj.body) {
    dataPayload = replaceVariables(String(reqObj.body), vars);
  }

  const startTime = Date.now();
  let statusCode = 0;
  let resHeaders: Record<string, string> = {};
  let resData: any = null;
  let errMessage: string | null = null;

  try {
    const httpsAgent = new https.Agent({
      rejectUnauthorized: options.allowSelfSignedSsl === false ? true : false,
    });
    const httpAgent = new http.Agent({ keepAlive: true });

    const axiosConfig: any = {
      url: targetUrl,
      method: (reqObj.method || 'GET').toLowerCase(),
      headers,
      httpsAgent,
      httpAgent,
      validateStatus: () => true,
      timeout: options.timeoutMs || 20000,
      transformResponse: [(data: any) => data],
    };

    if (!['get', 'head'].includes((reqObj.method || 'GET').toLowerCase()) && dataPayload !== undefined) {
      axiosConfig.data = dataPayload;
    }

    const res = await axios(axiosConfig);
    statusCode = res.status;
    if (res.headers) {
      Object.entries(res.headers).forEach(([k, v]) => {
        resHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v);
      });
    }
    const rawResText = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
    try {
      resData = JSON.parse(rawResText);
    } catch {
      resData = rawResText;
    }
  } catch (err: any) {
    errMessage = err.message || 'Request network error';
    resData = { error: errMessage, code: err.code };
    statusCode = 0;
  }

  const responseTime = Date.now() - startTime;

  return {
    url: targetUrl,
    statusCode,
    headers: resHeaders,
    body: resData,
    responseTime,
    error: errMessage,
    requestHeaders: headers,
    requestBody: dataPayload,
    method: reqObj.method || 'GET',
  };
}

function computeParityVerdict(
  baselineStatus: number,
  targetStatus: number,
  baselineBody: any,
  targetBody: any,
  diffs: DiffItem[] = []
): { verdict: string; badgeClass: string; findingAudit: string } {
  const isExactStatus = baselineStatus === targetStatus && baselineStatus > 0;
  const is2xx =
    baselineStatus >= 200 && baselineStatus < 300 && targetStatus >= 200 && targetStatus < 300;
  const isBothError = baselineStatus >= 400 && targetStatus >= 400;

  const criticalBodyDiffs = diffs.filter(
    (d) => d.severity === 'CRITICAL' && d.type !== 'STATUS_DIFF'
  );
  const warningDiffs = diffs.filter((d) => d.severity === 'WARNING');

  const bStr =
    typeof baselineBody === 'object' ? JSON.stringify(baselineBody) : String(baselineBody ?? '');
  const tStr =
    typeof targetBody === 'object' ? JSON.stringify(targetBody) : String(targetBody ?? '');
  const bodyEqual = bStr === tStr;

  if (isExactStatus && (bodyEqual || (criticalBodyDiffs.length === 0 && warningDiffs.length === 0))) {
    return {
      verdict: 'EXACT MATCH',
      badgeClass: 'v-exact',
      findingAudit: `Status ${baselineStatus}, identical response structure & values`,
    };
  }

  if (is2xx) {
    if (criticalBodyDiffs.length > 0) {
      const samplePaths = criticalBodyDiffs
        .slice(0, 3)
        .map((d) => d.path)
        .join(', ');
      return {
        verdict: 'SCHEMA DRIFT',
        badgeClass: 'v-parity',
        findingAudit: `Both returned HTTP ${targetStatus}, but ${criticalBodyDiffs.length} critical schema/type diff(s) found (${samplePaths})`,
      };
    }

    return {
      verdict: 'SEMANTIC MATCH',
      badgeClass: 'v-semantic',
      findingAudit: `Status ${targetStatus} compliant (${warningDiffs.length} non-breaking value variation(s))`,
    };
  }

  if (isBothError) {
    if (baselineStatus === targetStatus && criticalBodyDiffs.length === 0) {
      return {
        verdict: 'ERROR PARITY',
        badgeClass: 'v-parity',
        findingAudit: `Both returned HTTP ${targetStatus} with aligned error schema`,
      };
    }
    return {
      verdict: 'ERROR PARITY',
      badgeClass: 'v-parity',
      findingAudit: `Both returned client/server error (Baseline=${baselineStatus}, Target=${targetStatus})`,
    };
  }

  if (targetStatus === 0 || baselineStatus === 0) {
    return {
      verdict: 'STATUS MISMATCH',
      badgeClass: 'v-mismatch',
      findingAudit: `Connection/Network error: Baseline=${baselineStatus || 'ERR'} vs Target=${targetStatus || 'ERR'}`,
    };
  }

  return {
    verdict: 'STATUS MISMATCH',
    badgeClass: 'v-mismatch',
    findingAudit: `HTTP Status divergence: Baseline=${baselineStatus} vs Target=${targetStatus}`,
  };
}

function cleanPath(rawUrl: string): string {
  try {
    const cleanedVars = rawUrl.replace(/\{\{[^}]+\}\}/g, 'http://placeholder.local');
    const u = new URL(
      cleanedVars.startsWith('http')
        ? cleanedVars
        : `http://placeholder.local${cleanedVars.startsWith('/') ? '' : '/'}${cleanedVars}`
    );
    return u.pathname.replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
  } catch {
    return rawUrl
      .replace(/^https?:\/\/[^/]+/, '')
      .split('?')[0]
      .replace(/\/+/g, '/')
      .replace(/\/$/, '')
      .toLowerCase();
  }
}

function normalizePathForMatching(rawUrl: string): string {
  const p = cleanPath(rawUrl);
  return p
    .replace(/^\/(?:api|v[0-9]+|services?|rest|gateway)(?:\/v[0-9]+)?(?=\/)/, '')
    .replace(/(?<=\/)(:[a-zA-Z0-9_-]+|\{[a-zA-Z0-9_-]+\}|\{\{[a-zA-Z0-9_-]+\}\}|[0-9]+)(?=\/|$)/g, '*');
}

function scoreEndpointMatch(baseReq: any, tr: any): number {
  if ((baseReq.method || 'GET').toUpperCase() !== (tr.method || 'GET').toUpperCase()) return 0;

  if (baseReq.name && tr.name && baseReq.name.trim().toLowerCase() === tr.name.trim().toLowerCase()) {
    return 100;
  }

  const bPath = cleanPath(baseReq.url);
  const tPath = cleanPath(tr.url);
  if (bPath && tPath && bPath === tPath) return 95;

  const bNorm = normalizePathForMatching(baseReq.url);
  const tNorm = normalizePathForMatching(tr.url);
  if (bNorm && tNorm && bNorm === tNorm) return 90;

  // Match last 2 meaningful segments only if at least 2 segments exist and aren't both '*'
  const bSegs = bNorm.split('/').filter(Boolean);
  const tSegs = tNorm.split('/').filter(Boolean);
  if (bSegs.length >= 2 && tSegs.length >= 2) {
    const bTail = `${bSegs[bSegs.length - 2]}/${bSegs[bSegs.length - 1]}`;
    const tTail = `${tSegs[tSegs.length - 2]}/${tSegs[tSegs.length - 1]}`;
    if (bTail === tTail && bTail !== '*/*') return 75;
  }

  return 0;
}

export async function POST(req: Request) {
  try {
    const {
      baselineCollectionId,
      targetCollectionIds = [],
      baselineEnvironmentId = null,
      targetEnvironmentId = null,
      manualMappings = {},
      mode = 'EXACT',
      ignoredFields = ['timestamp', 'requestId', 'createdAt', 'updatedAt', 'token', 'access_token'],
      compareHeaders = true,
      workspaceId = 'default-workspace-id',
      runLive = true,
      baselineToken = '',
      targetToken = '',
      customHeaders = [],
      localHeaders = [],
      baselineCustomizations = null,
      targetCustomizations = null,
      inMemoryTargetRequests = null,
      allowSelfSignedSsl = true,
      timeoutMs = 20000,
    } = await req.json();

    const headersList =
      Array.isArray(customHeaders) && customHeaders.length > 0 ? customHeaders : localHeaders;

    if (!baselineCollectionId || targetCollectionIds.length === 0) {
      return NextResponse.json(
        { error: 'Baseline and at least one target collection are required' },
        { status: 400 }
      );
    }

    const [baselineCol, targetCols, baseEnvVars, targetEnvVars] = await Promise.all([
      prisma.collection.findUnique({
        where: { id: baselineCollectionId },
        include: { requests: { orderBy: { order: 'asc' } }, folders: true },
      }),
      prisma.collection.findMany({
        where: { id: { in: targetCollectionIds } },
        include: { requests: { orderBy: { order: 'asc' } }, folders: true },
      }),
      loadEnvironmentVariablesMap(baselineEnvironmentId),
      loadEnvironmentVariablesMap(targetEnvironmentId),
    ]);

    if (!baselineCol) {
      return NextResponse.json({ error: 'Baseline collection not found' }, { status: 404 });
    }

    if (Array.isArray(inMemoryTargetRequests) && inMemoryTargetRequests.length > 0 && targetCols.length > 0) {
      targetCols[0].requests = inMemoryTargetRequests;
    }

    const diffResults: any[] = [];
    let totalMatched = 0;
    let totalDiffs = 0;
    const isLiveExecution = runLive !== false;

    for (const targetCol of targetCols) {
      const targetCustomConfig = targetCustomizations?.[targetCol.id] || targetCustomizations;

      // 1-to-1 Pairing between baselineCol.requests and targetCol.requests
      const claimedTargetIds = new Set<string>();
      const pairs: Array<{ baseReq: any | null; targetReq: any | null }> = [];

      for (const baseReq of baselineCol.requests) {
        // Check explicit manual mapping first
        const explicitTargetId = manualMappings?.[baseReq.id];
        if (explicitTargetId) {
          const explicitTarget = targetCol.requests.find((t) => t.id === explicitTargetId);
          if (explicitTarget) {
            claimedTargetIds.add(explicitTarget.id);
            pairs.push({ baseReq, targetReq: explicitTarget });
            continue;
          }
        }

        // Best scored unclaimed target match
        let bestCandidate: any = null;
        let bestScore = 0;
        for (const tr of targetCol.requests) {
          if (claimedTargetIds.has(tr.id)) continue;
          const sc = scoreEndpointMatch(baseReq, tr);
          if (sc > bestScore) {
            bestScore = sc;
            bestCandidate = tr;
          }
        }

        if (bestCandidate && bestScore >= 75) {
          claimedTargetIds.add(bestCandidate.id);
          pairs.push({ baseReq, targetReq: bestCandidate });
        } else {
          pairs.push({ baseReq, targetReq: null });
        }
      }

      // Also include Target-only endpoints (ADDED_IN_TARGET) so nothing is silently hidden!
      for (const tr of targetCol.requests) {
        if (!claimedTargetIds.has(tr.id)) {
          pairs.push({ baseReq: null, targetReq: tr });
        }
      }

      const BATCH_SIZE = 8;
      for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
        const batch = pairs.slice(i, i + BATCH_SIZE);

        const batchItems = await Promise.all(
          batch.map(async ({ baseReq, targetReq }) => {
            if (baseReq && !targetReq) {
              totalDiffs++;
              return {
                baselineRequestId: baseReq.id,
                targetRequestId: null,
                endpoint: baseReq.name,
                name: baseReq.name,
                method: baseReq.method,
                url: null,
                baselineUrl: baseReq.url,
                targetCollection: targetCol.name,
                baselineStatusCode: null,
                baselineStatus: null,
                targetStatusCode: null,
                targetStatus: null,
                status: 'MISSING_IN_TARGET',
                verdict: 'MISSING IN TARGET',
                verdictClass: 'v-mismatch',
                findingAudit: `Endpoint '${baseReq.method} ${baseReq.url}' exists in Baseline '${baselineCol.name}' but is missing in Target '${targetCol.name}'`,
                baselineCurl: buildCurlFromRequest({
                  method: baseReq.method,
                  url: baseReq.url,
                  headers: baseReq.headers as any,
                  queryParams: baseReq.queryParams as any,
                  bodyType: baseReq.bodyType,
                  body: baseReq.body,
                  auth: baseReq.auth,
                }),
                targetCurl: `# Missing in Target Collection (${targetCol.name})`,
                targetResponse: { error: 'Endpoint missing in target collection' },
                targetBody: { error: 'Endpoint missing in target collection' },
                baselineResponse: null,
                baselineBody: null,
                diffs: [
                  {
                    path: 'endpoint',
                    type: 'MISSING',
                    message: `Endpoint '${baseReq.method} ${baseReq.url}' missing in Target '${targetCol.name}'`,
                    severity: 'CRITICAL',
                  },
                ],
              };
            }

            if (!baseReq && targetReq) {
              totalDiffs++;
              return {
                baselineRequestId: null,
                targetRequestId: targetReq.id,
                endpoint: targetReq.name,
                name: targetReq.name,
                method: targetReq.method,
                url: targetReq.url,
                baselineUrl: null,
                targetCollection: targetCol.name,
                baselineStatusCode: null,
                baselineStatus: null,
                targetStatusCode: null,
                targetStatus: null,
                status: 'ADDED_IN_TARGET',
                verdict: 'ADDED IN TARGET',
                verdictClass: 'v-semantic',
                findingAudit: `New endpoint '${targetReq.method} ${targetReq.url}' exists in Target '${targetCol.name}' with no counterpart in Baseline '${baselineCol.name}'`,
                baselineCurl: `# Not present in Baseline Collection (${baselineCol.name})`,
                targetCurl: buildCurlFromRequest({
                  method: targetReq.method,
                  url: targetReq.url,
                  headers: targetReq.headers as any,
                  queryParams: targetReq.queryParams as any,
                  bodyType: targetReq.bodyType,
                  body: targetReq.body,
                  auth: targetReq.auth,
                }),
                targetResponse: null,
                targetBody: null,
                baselineResponse: { info: 'Not present in baseline collection' },
                baselineBody: { info: 'Not present in baseline collection' },
                diffs: [
                  {
                    path: 'endpoint',
                    type: 'ADDED',
                    message: `Endpoint '${targetReq.method} ${targetReq.url}' was added in Target '${targetCol.name}'`,
                    severity: 'INFO',
                  },
                ],
              };
            }

            // Matched Pair!
            const matchReq = targetReq!;
            if (isLiveExecution) {
              const isBaseLocal =
                baseReq.url.includes('127.0.0.1') || baseReq.url.includes('localhost');
              const isTargetLocal =
                matchReq.url.includes('127.0.0.1') || matchReq.url.includes('localhost');

              const [baselineRes, targetRes] = await Promise.all([
                dispatchEndpoint(baseReq, baselineToken, {
                  isLocal: isBaseLocal,
                  role: 'BASELINE',
                  envVars: baseEnvVars,
                  customHeaders: headersList,
                  collectionHeaders: baselineCustomizations?.headers,
                  collectionParams: baselineCustomizations?.params,
                  endpointOverrides: baselineCustomizations?.endpointOverrides,
                  allowSelfSignedSsl,
                  timeoutMs,
                }),
                dispatchEndpoint(matchReq, targetToken, {
                  isLocal: isTargetLocal,
                  role: 'TARGET',
                  envVars: targetEnvVars,
                  customHeaders: headersList,
                  collectionHeaders: targetCustomConfig?.headers,
                  collectionParams: targetCustomConfig?.params,
                  endpointOverrides: targetCustomConfig?.endpointOverrides,
                  allowSelfSignedSsl,
                  timeoutMs,
                }),
              ]);

              const comparison = compareResponses(
                {
                  statusCode: baselineRes.statusCode,
                  headers: baselineRes.headers,
                  body: baselineRes.body,
                  responseTime: baselineRes.responseTime,
                },
                {
                  statusCode: targetRes.statusCode,
                  headers: targetRes.headers,
                  body: targetRes.body,
                  responseTime: targetRes.responseTime,
                },
                { mode: mode as any, ignoredFields, compareHeaders }
              );

              const verdictInfo = computeParityVerdict(
                baselineRes.statusCode,
                targetRes.statusCode,
                baselineRes.body,
                targetRes.body,
                comparison.diffs
              );

              const isMatch =
                verdictInfo.verdict === 'EXACT MATCH' ||
                verdictInfo.verdict === 'SEMANTIC MATCH' ||
                (comparison.isMatch && baselineRes.statusCode === targetRes.statusCode && baselineRes.statusCode > 0);

              if (isMatch) totalMatched++;
              else totalDiffs++;

              const targetCurl = buildCurlFromRequest({
                method: matchReq.method,
                url: targetRes.url,
                headers: targetRes.requestHeaders,
                bodyType: matchReq.bodyType,
                body: targetRes.requestBody,
              });
              const baselineCurl = buildCurlFromRequest({
                method: baseReq.method,
                url: baselineRes.url,
                headers: baselineRes.requestHeaders,
                bodyType: baseReq.bodyType,
                body: baselineRes.requestBody,
              });

              return {
                baselineRequestId: baseReq.id,
                targetRequestId: matchReq.id,
                endpoint: baseReq.name,
                name: baseReq.name,
                method: baseReq.method,
                url: targetRes.url,
                baselineUrl: baselineRes.url,
                targetCollection: targetCol.name,
                baselineStatusCode: baselineRes.statusCode,
                baselineStatus: baselineRes.statusCode,
                targetStatusCode: targetRes.statusCode,
                targetStatus: targetRes.statusCode,
                responseTime: targetRes.responseTime,
                baselineResponseTime: baselineRes.responseTime,
                baselineResponse: baselineRes.body,
                baselineBody: baselineRes.body,
                targetResponse: targetRes.body,
                targetBody: targetRes.body,
                baselineResponseHeaders: baselineRes.headers,
                targetResponseHeaders: targetRes.headers,
                matchPercentage: comparison.matchPercentage,
                status: isMatch ? 'MATCHED' : 'DIFFERENCES_FOUND',
                diffs: comparison.diffs,
                verdict: verdictInfo.verdict,
                verdictClass: verdictInfo.badgeClass,
                findingAudit: verdictInfo.findingAudit,
                targetCurl,
                baselineCurl,
                targetRequestHeaders: targetRes.requestHeaders,
                targetHeaders: targetRes.requestHeaders,
                targetRequestBody: targetRes.requestBody,
                baselineRequestHeaders: baselineRes.requestHeaders,
                baselineHeaders: baselineRes.requestHeaders,
                baselineRequestBody: baselineRes.requestBody,
              };
            } else {
              // Static Definition Comparison
              const getEffectiveHeaders = (r: any, customHdrs?: any[], vars?: Record<string, string>) => {
                const hdrs: Record<string, string> = {};
                if (Array.isArray(r.headers)) {
                  r.headers.forEach((h: any) => {
                    if (h && h.enabled !== false && h.key) {
                      hdrs[replaceVariables(h.key, vars)] = replaceVariables(String(h.value ?? ''), vars);
                    }
                  });
                }
                if (Array.isArray(customHdrs)) {
                  customHdrs.forEach((h: any) => {
                    if (!h || !h.key) return;
                    if (h.enabled === false) {
                      Object.keys(hdrs).forEach((k) => {
                        if (k.toLowerCase() === h.key.toLowerCase()) delete hdrs[k];
                      });
                    } else {
                      hdrs[replaceVariables(h.key, vars)] = replaceVariables(String(h.value ?? ''), vars);
                    }
                  });
                }
                return hdrs;
              };

              const effBaseHeaders = getEffectiveHeaders(baseReq, baselineCustomizations?.headers, baseEnvVars);
              const effTargetHeaders = getEffectiveHeaders(matchReq, targetCustomConfig?.headers, targetEnvVars);

              let parsedBaseBody: any = baseReq.body;
              let parsedTargetBody: any = matchReq.body;
              try {
                if (typeof parsedBaseBody === 'string' && parsedBaseBody.trim()) parsedBaseBody = JSON.parse(parsedBaseBody);
              } catch {}
              try {
                if (typeof parsedTargetBody === 'string' && parsedTargetBody.trim()) parsedTargetBody = JSON.parse(parsedTargetBody);
              } catch {}

              const reqHeaderDiffs = compareObjects(
                effBaseHeaders,
                effTargetHeaders,
                { mode: 'EXACT', ignoredFields },
                'request.headers'
              );
              const reqBodyDiffs = compareObjects(
                parsedBaseBody,
                parsedTargetBody,
                { mode: mode as any, ignoredFields },
                'request.body'
              );
              const allDiffs = [...reqHeaderDiffs, ...reqBodyDiffs];

              const isMatch = allDiffs.length === 0;
              if (isMatch) totalMatched++;
              else totalDiffs++;

              const targetCurl = buildCurlFromRequest({
                method: matchReq.method,
                url: replaceVariables(matchReq.url, targetEnvVars),
                headers: effTargetHeaders,
                bodyType: matchReq.bodyType,
                body: matchReq.body,
              });
              const baselineCurl = buildCurlFromRequest({
                method: baseReq.method,
                url: replaceVariables(baseReq.url, baseEnvVars),
                headers: effBaseHeaders,
                bodyType: baseReq.bodyType,
                body: baseReq.body,
              });

              return {
                baselineRequestId: baseReq.id,
                targetRequestId: matchReq.id,
                endpoint: baseReq.name,
                name: baseReq.name,
                method: baseReq.method,
                url: replaceVariables(matchReq.url, targetEnvVars),
                baselineUrl: replaceVariables(baseReq.url, baseEnvVars),
                targetCollection: targetCol.name,
                baselineStatusCode: 200,
                baselineStatus: 200,
                targetStatusCode: isMatch ? 200 : 400,
                targetStatus: isMatch ? 200 : 400,
                responseTime: 0,
                baselineResponseTime: 0,
                baselineResponse: parsedBaseBody || { method: baseReq.method, url: baseReq.url },
                baselineBody: parsedBaseBody || { method: baseReq.method, url: baseReq.url },
                targetResponse: parsedTargetBody || { method: matchReq.method, url: matchReq.url },
                targetBody: parsedTargetBody || { method: matchReq.method, url: matchReq.url },
                status: isMatch ? 'MATCHED' : 'DIFFERENCES_FOUND',
                diffs: allDiffs,
                verdict: isMatch ? 'EXACT MATCH' : 'SCHEMA DRIFT',
                verdictClass: isMatch ? 'v-exact' : 'v-parity',
                findingAudit: isMatch
                  ? 'Static definitions & request schemas match'
                  : `Static definition differences: ${allDiffs.length} field/header variation(s)`,
                targetCurl,
                baselineCurl,
                targetRequestHeaders: effTargetHeaders,
                targetHeaders: effTargetHeaders,
                targetRequestBody: matchReq.body,
                baselineRequestHeaders: effBaseHeaders,
                baselineHeaders: effBaseHeaders,
                baselineRequestBody: baseReq.body,
              };
            }
          })
        );

        diffResults.push(...batchItems);
      }
    }

    const totalCompared = diffResults.length;
    const matchRate =
      totalCompared > 0 ? parseFloat(((totalMatched / totalCompared) * 100).toFixed(1)) : 0;

    const comparisonRun = await prisma.comparisonRun.create({
      data: {
        workspaceId,
        name: `${isLiveExecution ? 'Live Parity' : 'Static Audit'}: ${baselineCol.name} vs ${targetCols
          .map((c) => c.name)
          .join(', ')}`,
        baselineCollectionId,
        targetCollectionIds,
        mode,
        ignoredFields,
        summary: {
          totalEndpoints: totalCompared,
          totalMatched,
          totalDiffs,
          baselineName: baselineCol.name,
          targetName: targetCols.map((c) => c.name).join(', '),
          targetCount: targetCols.length,
          runLive: isLiveExecution,
          matchRate,
        },
        diffs: diffResults,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        action: 'RUN_PARITY_COMPARISON',
        target: comparisonRun.name,
        details: {
          comparisonRunId: comparisonRun.id,
          totalEndpoints: totalCompared,
          totalMatched,
          totalDiffs,
          matchRate,
        },
      },
    });

    return NextResponse.json({
      success: true,
      comparisonRun,
    });
  } catch (error: any) {
    console.error('Comparator error:', error);
    return NextResponse.json({ error: error.message || 'Comparison failed' }, { status: 500 });
  }
}
