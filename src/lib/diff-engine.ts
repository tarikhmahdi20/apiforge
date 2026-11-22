export interface DiffItem {
  path: string;
  type:
    | 'ADDED'
    | 'REMOVED'
    | 'MISSING'
    | 'CHANGED_VALUE'
    | 'CHANGED_TYPE'
    | 'ARRAY_DIFF'
    | 'HEADER_DIFF'
    | 'STATUS_DIFF'
    | 'RESPONSE_TIME_DIFF';
  baselineValue?: any;
  targetValue?: any;
  message: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
}

export interface ComparisonConfig {
  mode: 'EXACT' | 'STRUCTURAL' | 'VALUE' | 'SCHEMA' | 'FLEXIBLE';
  ignoredFields: string[];
  ignoredHeaders?: string[];
  compareHeaders?: boolean;
  arrayMatchKeys?: string[];
}

export interface LineDiffRow {
  lineNumberLeft: number | null;
  lineNumberRight: number | null;
  leftText: string;
  rightText: string;
  type: 'equal' | 'added' | 'removed' | 'modified';
}

const DEFAULT_IGNORED_HEADERS = [
  'date',
  'etag',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'cf-ray',
  'cf-cache-status',
  'x-request-id',
  'x-correlation-id',
  'x-amzn-trace-id',
  'set-cookie',
  'age',
  'vary',
];

const CANDIDATE_ARRAY_KEYS = ['id', '_id', 'uuid', 'code', 'key', 'sku', 'slug', 'name'];

function getPreciseType(val: any): string {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

function isPathIgnored(currentPath: string, ignoredFields: string[]): boolean {
  if (!currentPath || !Array.isArray(ignoredFields) || ignoredFields.length === 0) return false;

  const cleanNoArray = currentPath.replace(/\[\d+\]/g, '');
  const leaf = cleanNoArray.split('.').pop() || '';

  for (const rawRule of ignoredFields) {
    const rule = rawRule.trim();
    if (!rule) continue;

    // Direct field name match
    if (rule.toLowerCase() === leaf.toLowerCase()) return true;

    // JSONPath / dotted path match (e.g. $.data.updatedAt or body.meta.traceId or *.updatedAt)
    const normalizedRule = rule.replace(/^\$\.?/, '').replace(/\[\*\]/g, '');
    if (normalizedRule.includes('.')) {
      const regexPattern = normalizedRule
        .split('.')
        .map((seg) => (seg === '*' ? '[^.]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        .join('\\.');
      const re = new RegExp(`(?:^|\\.)${regexPattern}$`, 'i');
      if (re.test(cleanNoArray)) return true;
    }
  }

  return false;
}

function detectArrayPrimaryKey(arrA: any[], arrB: any[], customKeys?: string[]): string | null {
  const sampleA = arrA.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  const sampleB = arrB.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  if (sampleA.length === 0 || sampleB.length === 0) return null;

  const keysToTry = [...(customKeys || []), ...CANDIDATE_ARRAY_KEYS];
  for (const candidate of keysToTry) {
    const allHaveA = sampleA.every((item) => candidate in item && (typeof item[candidate] === 'string' || typeof item[candidate] === 'number'));
    const allHaveB = sampleB.every((item) => candidate in item && (typeof item[candidate] === 'string' || typeof item[candidate] === 'number'));
    if (allHaveA && allHaveB) {
      return candidate;
    }
  }
  return null;
}

interface InternalCompareMetrics {
  totalNodes: number;
}

function compareObjectsInternal(
  baseline: any,
  target: any,
  config: ComparisonConfig,
  currentPath: string,
  metrics: InternalCompareMetrics
): DiffItem[] {
  const diffs: DiffItem[] = [];

  if (isPathIgnored(currentPath, config.ignoredFields)) {
    return diffs;
  }

  metrics.totalNodes += 1;

  if (baseline === target) return diffs;

  if (baseline === undefined && target !== undefined) {
    diffs.push({
      path: currentPath || 'root',
      type: 'ADDED',
      targetValue: target,
      message: `Field '${currentPath}' was added in target`,
      severity: config.mode === 'EXACT' ? 'WARNING' : 'INFO',
    });
    return diffs;
  }

  if (baseline !== undefined && target === undefined) {
    diffs.push({
      path: currentPath || 'root',
      type: 'REMOVED',
      baselineValue: baseline,
      message: `Field '${currentPath}' is missing in target`,
      severity: 'CRITICAL',
    });
    return diffs;
  }

  const baselineType = getPreciseType(baseline);
  const targetType = getPreciseType(target);

  if (baselineType !== targetType) {
    // Allow null vs primitive in FLEXIBLE mode as WARNING instead of CRITICAL if desired, otherwise CRITICAL
    diffs.push({
      path: currentPath || 'root',
      type: 'CHANGED_TYPE',
      baselineValue: baselineType === 'null' ? null : baselineType,
      targetValue: targetType === 'null' ? null : targetType,
      message: `Type changed at '${currentPath || 'root'}': '${baselineType}' -> '${targetType}'`,
      severity: config.mode === 'FLEXIBLE' && (baselineType === 'null' || targetType === 'null') ? 'WARNING' : 'CRITICAL',
    });
    return diffs;
  }

  // Primitive types (string, number, boolean, null)
  if (baselineType !== 'object' && baselineType !== 'array') {
    if (config.mode === 'STRUCTURAL' || config.mode === 'SCHEMA') {
      return diffs;
    }

    if (baseline !== target) {
      diffs.push({
        path: currentPath || 'root',
        type: 'CHANGED_VALUE',
        baselineValue: baseline,
        targetValue: target,
        message: `Value changed at '${currentPath || 'root'}': '${baseline}' -> '${target}'`,
        severity: config.mode === 'FLEXIBLE' ? 'INFO' : 'WARNING',
      });
    }
    return diffs;
  }

  // Arrays
  if (baselineType === 'array' && targetType === 'array') {
    if (baseline.length !== target.length) {
      diffs.push({
        path: currentPath || 'root',
        type: 'ARRAY_DIFF',
        baselineValue: baseline.length,
        targetValue: target.length,
        message: `Array length mismatch at '${currentPath}': baseline has ${baseline.length} items, target has ${target.length} items`,
        severity: config.mode === 'SCHEMA' ? 'INFO' : 'WARNING',
      });
    }

    // In SCHEMA mode, validate structural parity against first element archetype if non-empty
    if (config.mode === 'SCHEMA') {
      if (baseline.length > 0 && target.length > 0) {
        diffs.push(
          ...compareObjectsInternal(baseline[0], target[0], config, `${currentPath}[0]`, metrics)
        );
      }
      return diffs;
    }

    // Keyed array matching in FLEXIBLE / STRUCTURAL / VALUE modes when primary key exists
    const matchKey =
      config.mode !== 'EXACT' ? detectArrayPrimaryKey(baseline, target, config.arrayMatchKeys) : null;

    if (matchKey) {
      const targetByKey = new Map<string, any>();
      target.forEach((item: any) => {
        targetByKey.set(String(item[matchKey]), item);
      });

      const matchedTargetKeys = new Set<string>();
      baseline.forEach((baseItem: any) => {
        const kVal = String(baseItem[matchKey]);
        const itemPath = `${currentPath}[${matchKey}=${kVal}]`;
        if (!targetByKey.has(kVal)) {
          diffs.push({
            path: itemPath,
            type: 'REMOVED',
            baselineValue: baseItem,
            message: `Array item with ${matchKey}='${kVal}' missing in target`,
            severity: 'WARNING',
          });
        } else {
          matchedTargetKeys.add(kVal);
          diffs.push(
            ...compareObjectsInternal(baseItem, targetByKey.get(kVal), config, itemPath, metrics)
          );
        }
      });

      target.forEach((tgtItem: any) => {
        const kVal = String(tgtItem[matchKey]);
        if (!matchedTargetKeys.has(kVal)) {
          diffs.push({
            path: `${currentPath}[${matchKey}=${kVal}]`,
            type: 'ADDED',
            targetValue: tgtItem,
            message: `Array item with ${matchKey}='${kVal}' added in target`,
            severity: 'INFO',
          });
        }
      });

      return diffs;
    }

    const minLen = Math.min(baseline.length, target.length);
    for (let i = 0; i < minLen; i++) {
      diffs.push(
        ...compareObjectsInternal(baseline[i], target[i], config, `${currentPath}[${i}]`, metrics)
      );
    }
    return diffs;
  }

  // Plain Objects
  const baselineKeys = Object.keys(baseline);
  const targetKeys = Object.keys(target);
  const allKeys = new Set([...baselineKeys, ...targetKeys]);

  allKeys.forEach((key) => {
    const keyPath = currentPath ? `${currentPath}.${key}` : key;
    if (isPathIgnored(keyPath, config.ignoredFields)) return;

    if (!(key in target)) {
      metrics.totalNodes += 1;
      diffs.push({
        path: keyPath,
        type: 'REMOVED',
        baselineValue: baseline[key],
        message: `Key '${keyPath}' is missing in target response`,
        severity: 'CRITICAL',
      });
    } else if (!(key in baseline)) {
      metrics.totalNodes += 1;
      diffs.push({
        path: keyPath,
        type: 'ADDED',
        targetValue: target[key],
        message: `Key '${keyPath}' was added in target response`,
        severity: config.mode === 'EXACT' ? 'WARNING' : 'INFO',
      });
    } else {
      diffs.push(...compareObjectsInternal(baseline[key], target[key], config, keyPath, metrics));
    }
  });

  return diffs;
}

export function compareObjects(
  baseline: any,
  target: any,
  config: ComparisonConfig = {
    mode: 'EXACT',
    ignoredFields: ['timestamp', 'requestId', 'createdAt', 'updatedAt', 'token'],
  },
  currentPath = ''
): DiffItem[] {
  const metrics: InternalCompareMetrics = { totalNodes: 0 };
  return compareObjectsInternal(baseline, target, config, currentPath, metrics);
}

export function compareResponseHeaders(
  baselineHeaders: Record<string, string> = {},
  targetHeaders: Record<string, string> = {},
  ignoredHeaders: string[] = DEFAULT_IGNORED_HEADERS
): DiffItem[] {
  const diffs: DiffItem[] = [];
  const ignoredSet = new Set(ignoredHeaders.map((h) => h.toLowerCase().trim()));

  const normBase: Record<string, string> = {};
  const normTarget: Record<string, string> = {};

  Object.entries(baselineHeaders || {}).forEach(([k, v]) => {
    const lk = k.toLowerCase().trim();
    if (!ignoredSet.has(lk)) normBase[lk] = String(v ?? '').trim();
  });

  Object.entries(targetHeaders || {}).forEach(([k, v]) => {
    const lk = k.toLowerCase().trim();
    if (!ignoredSet.has(lk)) normTarget[lk] = String(v ?? '').trim();
  });

  // Specifically compare security/content-type/cache/custom headers that matter
  const importantPrefixes = ['content-type', 'cache-control', 'access-control-', 'x-ratelimit-', 'www-authenticate'];
  const allHeaderKeys = new Set([...Object.keys(normBase), ...Object.keys(normTarget)]);

  allHeaderKeys.forEach((hk) => {
    const bVal = normBase[hk];
    const tVal = normTarget[hk];

    // Normalize minor content-type charset differences as INFO
    if (hk === 'content-type' && bVal && tVal) {
      const bMedia = bVal.split(';')[0].trim().toLowerCase();
      const tMedia = tVal.split(';')[0].trim().toLowerCase();
      if (bMedia !== tMedia) {
        diffs.push({
          path: `headers.${hk}`,
          type: 'HEADER_DIFF',
          baselineValue: bVal,
          targetValue: tVal,
          message: `Content-Type media mismatch: '${bVal}' vs '${tVal}'`,
          severity: 'CRITICAL',
        });
      } else if (bVal.toLowerCase() !== tVal.toLowerCase()) {
        diffs.push({
          path: `headers.${hk}`,
          type: 'HEADER_DIFF',
          baselineValue: bVal,
          targetValue: tVal,
          message: `Header '${hk}' charset/parameter variation: '${bVal}' -> '${tVal}'`,
          severity: 'INFO',
        });
      }
      return;
    }

    const isImportant = importantPrefixes.some((p) => hk.startsWith(p));
    if (!isImportant) return;

    if (bVal !== undefined && tVal === undefined) {
      diffs.push({
        path: `headers.${hk}`,
        type: 'HEADER_DIFF',
        baselineValue: bVal,
        targetValue: undefined,
        message: `Response header '${hk}' missing in target (was '${bVal}')`,
        severity: 'INFO',
      });
    } else if (bVal !== undefined && tVal !== undefined && bVal !== tVal) {
      diffs.push({
        path: `headers.${hk}`,
        type: 'HEADER_DIFF',
        baselineValue: bVal,
        targetValue: tVal,
        message: `Response header '${hk}' changed: '${bVal}' -> '${tVal}'`,
        severity: 'INFO',
      });
    }
  });

  return diffs;
}

export function compareResponses(
  baselineRes: { statusCode: number; headers: Record<string, string>; body: any; responseTime: number },
  targetRes: { statusCode: number; headers: Record<string, string>; body: any; responseTime: number },
  config: ComparisonConfig = {
    mode: 'EXACT',
    ignoredFields: ['timestamp', 'requestId', 'createdAt', 'updatedAt', 'token'],
  }
): { diffs: DiffItem[]; isMatch: boolean; matchPercentage: number } {
  const diffs: DiffItem[] = [];
  const metrics: InternalCompareMetrics = { totalNodes: 1 }; // +1 for status code

  // 1. Status Code Diff
  if (baselineRes.statusCode !== targetRes.statusCode) {
    diffs.push({
      path: 'status_code',
      type: 'STATUS_DIFF',
      baselineValue: baselineRes.statusCode,
      targetValue: targetRes.statusCode,
      message: `Status code mismatch: Baseline ${baselineRes.statusCode} vs Target ${targetRes.statusCode}`,
      severity: 'CRITICAL',
    });
  }

  // 2. Response Headers Diff
  if (config.compareHeaders !== false) {
    const headerDiffs = compareResponseHeaders(
      baselineRes.headers,
      targetRes.headers,
      config.ignoredHeaders
    );
    diffs.push(...headerDiffs);
  }

  // 3. Response Time SLA Diff
  const timeDiff = Math.abs(baselineRes.responseTime - targetRes.responseTime);
  if (timeDiff > 500 && targetRes.responseTime > baselineRes.responseTime) {
    diffs.push({
      path: 'response_time',
      type: 'RESPONSE_TIME_DIFF',
      baselineValue: `${baselineRes.responseTime}ms`,
      targetValue: `${targetRes.responseTime}ms`,
      message: `Target latency regression (+${timeDiff}ms): Baseline ${baselineRes.responseTime}ms vs Target ${targetRes.responseTime}ms`,
      severity: 'INFO',
    });
  }

  // 4. Body Diffs
  let baselineBody = baselineRes.body;
  let targetBody = targetRes.body;

  if (typeof baselineBody === 'string') {
    try {
      baselineBody = JSON.parse(baselineBody);
    } catch {}
  }
  if (typeof targetBody === 'string') {
    try {
      targetBody = JSON.parse(targetBody);
    } catch {}
  }

  const bodyDiffs = compareObjectsInternal(baselineBody, targetBody, config, 'body', metrics);
  diffs.push(...bodyDiffs);

  const criticalCount = diffs.filter((d) => d.severity === 'CRITICAL').length;
  const warningCount = diffs.filter((d) => d.severity === 'WARNING').length;

  const isMatch =
    config.mode === 'EXACT' || config.mode === 'VALUE'
      ? criticalCount === 0 && warningCount === 0
      : criticalCount === 0;

  const significantDiffs = criticalCount + warningCount * 0.5;
  const totalCompared = Math.max(metrics.totalNodes, significantDiffs, 1);
  const rawPct = ((totalCompared - Math.min(totalCompared, significantDiffs)) / totalCompared) * 100;
  const matchPercentage = Math.max(0, Math.min(100, Math.round(rawPct)));

  return { diffs, isMatch, matchPercentage };
}

/**
 * Compute side-by-side LCS line diff for pretty-printed JSON or text payloads.
 */
export function computeLineDiff(baselinePayload: any, targetPayload: any): LineDiffRow[] {
  const formatPayload = (val: any): string => {
    if (val === undefined || val === null) return String(val ?? '');
    if (typeof val === 'string') {
      try {
        return JSON.stringify(JSON.parse(val), null, 2);
      } catch {
        return val;
      }
    }
    return JSON.stringify(val, null, 2);
  };

  const leftLines = formatPayload(baselinePayload).split('\n');
  const rightLines = formatPayload(targetPayload).split('\n');

  // Guard against huge payloads (>800 lines) with fast linear fallback
  if (leftLines.length * rightLines.length > 400_000) {
    const maxLen = Math.max(leftLines.length, rightLines.length);
    const rows: LineDiffRow[] = [];
    for (let i = 0; i < maxLen; i++) {
      const l = leftLines[i];
      const r = rightLines[i];
      if (l === r) {
        rows.push({ lineNumberLeft: i + 1, lineNumberRight: i + 1, leftText: l, rightText: r, type: 'equal' });
      } else if (l === undefined) {
        rows.push({ lineNumberLeft: null, lineNumberRight: i + 1, leftText: '', rightText: r, type: 'added' });
      } else if (r === undefined) {
        rows.push({ lineNumberLeft: i + 1, lineNumberRight: null, leftText: l, rightText: '', type: 'removed' });
      } else {
        rows.push({ lineNumberLeft: i + 1, lineNumberRight: i + 1, leftText: l, rightText: r, type: 'modified' });
      }
    }
    return rows;
  }

  const m = leftLines.length;
  const n = rightLines.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (leftLines[i] === rightLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const rawOps: Array<{ type: 'equal' | 'removed' | 'added'; leftIdx?: number; rightIdx?: number; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (leftLines[i] === rightLines[j]) {
      rawOps.push({ type: 'equal', leftIdx: i + 1, rightIdx: j + 1, text: leftLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: 'removed', leftIdx: i + 1, text: leftLines[i] });
      i++;
    } else {
      rawOps.push({ type: 'added', rightIdx: j + 1, text: rightLines[j] });
      j++;
    }
  }
  while (i < m) {
    rawOps.push({ type: 'removed', leftIdx: i + 1, text: leftLines[i] });
    i++;
  }
  while (j < n) {
    rawOps.push({ type: 'added', rightIdx: j + 1, text: rightLines[j] });
    j++;
  }

  // Pair adjacent removed + added blocks into side-by-side 'modified' rows for crisp visual alignment
  const rows: LineDiffRow[] = [];
  let k = 0;
  while (k < rawOps.length) {
    const op = rawOps[k];
    if (op.type === 'equal') {
      rows.push({
        lineNumberLeft: op.leftIdx ?? null,
        lineNumberRight: op.rightIdx ?? null,
        leftText: op.text,
        rightText: op.text,
        type: 'equal',
      });
      k++;
    } else {
      const removedChunk: typeof rawOps = [];
      const addedChunk: typeof rawOps = [];
      while (k < rawOps.length && rawOps[k].type === 'removed') {
        removedChunk.push(rawOps[k++]);
      }
      while (k < rawOps.length && rawOps[k].type === 'added') {
        addedChunk.push(rawOps[k++]);
      }
      const chunkMax = Math.max(removedChunk.length, addedChunk.length);
      for (let c = 0; c < chunkMax; c++) {
        const rem = removedChunk[c];
        const add = addedChunk[c];
        if (rem && add) {
          rows.push({
            lineNumberLeft: rem.leftIdx ?? null,
            lineNumberRight: add.rightIdx ?? null,
            leftText: rem.text,
            rightText: add.text,
            type: 'modified',
          });
        } else if (rem) {
          rows.push({
            lineNumberLeft: rem.leftIdx ?? null,
            lineNumberRight: null,
            leftText: rem.text,
            rightText: '',
            type: 'removed',
          });
        } else if (add) {
          rows.push({
            lineNumberLeft: null,
            lineNumberRight: add.rightIdx ?? null,
            leftText: '',
            rightText: add.text,
            type: 'added',
          });
        }
      }
    }
  }

  return rows;
}
