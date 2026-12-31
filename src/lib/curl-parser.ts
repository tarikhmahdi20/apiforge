export interface ParsedCurl {
  name?: string;
  method: string;
  url: string;
  rawUrl?: string;
  headers: { key: string; value: string; description?: string; enabled: boolean }[];
  queryParams: { key: string; value: string; description?: string; enabled: boolean }[];
  bodyType: 'none' | 'json' | 'raw' | 'x-www-form-urlencoded' | 'graphql' | 'form-data';
  body: string;
  auth?: {
    type: 'none' | 'bearer' | 'basic' | 'apiKey' | 'digest';
    token?: string;
    username?: string;
    password?: string;
    key?: string;
    value?: string;
    in?: 'header' | 'query';
  };
}

/** A literal % in a URL must not make the whole command unparseable. */
function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Shell-like tokenizer supporting single quotes, double quotes, ANSI-C $'...' quotes,
 * backslash line continuations, and Windows CMD ^ continuations.
 */
function tokenizeCurl(input: string): string[] {
  const normalized = input
    .replace(/```(?:bash|sh|curl|shell|cmd|powershell)?/gi, '')
    .replace(/```/g, '')
    .replace(/\[(https?:\/\/[^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$2')
    .replace(/\\\r?\n/g, ' ')
    .replace(/\^\r?\n/g, ' ')
    .replace(/`\r?\n/g, ' ')
    .replace(/\^"/g, '"')
    .trim();

  const tokens: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inAnsiSingle = false;
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];

    if (!inSingle && !inDouble && !inAnsiSingle) {
      if (ch === '$' && normalized[i + 1] === "'") {
        inAnsiSingle = true;
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        i++;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        i++;
        continue;
      }
      if (ch === '\\' && i + 1 < normalized.length) {
        current += normalized[i + 1];
        i += 2;
        continue;
      }
      if (/\s/.test(ch)) {
        if (current.length > 0) {
          tokens.push(current);
          current = '';
        }
        i++;
        continue;
      }
      current += ch;
      i++;
    } else if (inSingle) {
      if (ch === "'") {
        inSingle = false;
        i++;
      } else {
        current += ch;
        i++;
      }
    } else if (inAnsiSingle) {
      if (ch === '\\' && i + 1 < normalized.length) {
        const next = normalized[i + 1];
        if (next === 'n') current += '\n';
        else if (next === 'r') current += '\r';
        else if (next === 't') current += '\t';
        else current += next;
        i += 2;
      } else if (ch === "'") {
        inAnsiSingle = false;
        i++;
      } else {
        current += ch;
        i++;
      }
    } else if (inDouble) {
      if (ch === '\\' && i + 1 < normalized.length) {
        const next = normalized[i + 1];
        if (next === '"' || next === '\\' || next === '$') {
          current += next;
          i += 2;
        } else if (next === 'n') {
          current += '\n';
          i += 2;
        } else {
          current += ch + next;
          i += 2;
        }
      } else if (ch === '"') {
        inDouble = false;
        i++;
      } else {
        current += ch;
        i++;
      }
    }
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

export function parseCurlCommand(curlString: string): ParsedCurl {
  const result: ParsedCurl = {
    method: 'GET',
    url: '',
    rawUrl: '',
    headers: [],
    queryParams: [],
    bodyType: 'none',
    body: '',
    auth: { type: 'none' },
  };

  if (!curlString || typeof curlString !== 'string') return result;

  // Extract optional leading comment as request name (e.g. "# Create Order\ncurl ...")
  const commentMatch = curlString.trim().match(/^#\s*(.+)$/m);
  if (commentMatch && commentMatch[1]) {
    result.name = commentMatch[1].trim();
  }

  const tokens = tokenizeCurl(curlString);
  if (tokens.length === 0) return result;

  let explicitMethod: string | null = null;
  let rawUrl = '';
  const dataParts: string[] = [];
  const formFields: Array<{ key: string; value?: string; type: 'text' | 'file'; fileName?: string; enabled: boolean }> = [];
  let digest = false;
  let isUrlEncoded = false;
  let forceGet = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (i === 0 && /^curl(?:\.exe)?$/i.test(token)) {
      continue;
    }

    if (token === '-X' || token === '--request') {
      if (tokens[i + 1]) {
        explicitMethod = tokens[++i].toUpperCase();
      }
      continue;
    }

    if (token.startsWith('-X') && token.length > 2) {
      explicitMethod = token.slice(2).toUpperCase();
      continue;
    }

    if (token === '--url') {
      if (tokens[i + 1]) {
        rawUrl = tokens[++i];
      }
      continue;
    }

    if (token === '-H' || token === '--header') {
      if (tokens[i + 1]) {
        const rawHeader = tokens[++i];
        const colonIdx = rawHeader.indexOf(':');
        if (colonIdx > 0) {
          const key = rawHeader.slice(0, colonIdx).trim();
          const value = rawHeader.slice(colonIdx + 1).trim();
          result.headers.push({ key, value, description: '', enabled: true });
        }
      }
      continue;
    }

    if (token === '-b' || token === '--cookie') {
      if (tokens[i + 1]) {
        result.headers.push({ key: 'Cookie', value: tokens[++i], description: 'Cookie header', enabled: true });
      }
      continue;
    }

    if (token === '-A' || token === '--user-agent') {
      if (tokens[i + 1]) {
        result.headers.push({ key: 'User-Agent', value: tokens[++i], description: '', enabled: true });
      }
      continue;
    }

    if (token === '-u' || token === '--user') {
      if (tokens[i + 1]) {
        const creds = tokens[++i];
        const sep = creds.indexOf(':');
        if (sep > -1) {
          result.auth = {
            type: 'basic',
            username: creds.slice(0, sep),
            password: creds.slice(sep + 1),
          };
        } else {
          result.auth = { type: 'basic', username: creds, password: '' };
        }
      }
      continue;
    }

    if (
      token === '-d' ||
      token === '--data' ||
      token === '--data-raw' ||
      token === '--data-binary' ||
      token === '--data-ascii'
    ) {
      if (tokens[i + 1] !== undefined) {
        dataParts.push(tokens[++i]);
      }
      continue;
    }

    if (token === '--data-urlencode') {
      if (tokens[i + 1] !== undefined) {
        dataParts.push(tokens[++i]);
        isUrlEncoded = true;
      }
      continue;
    }

    if (token === '-F' || token === '--form' || token === '--form-string') {
      const field = tokens[++i] ?? '';
      const eq = field.indexOf('=');
      if (eq > 0) {
        const value = field.slice(eq + 1);
        const file = token !== '--form-string' && /^[@<]/.test(value) ? value.slice(1).split(';')[0].replace(/^"|"$/g, '') : null;
        formFields.push(
          file !== null
            ? { key: field.slice(0, eq), type: 'file', fileName: file.split(/[\\/]/).pop() || 'file', enabled: true }
            : { key: field.slice(0, eq), value, type: 'text', enabled: true }
        );
      }
      continue;
    }

    if (token === '--digest') {
      digest = true;
      continue;
    }

    if (token === '-G' || token === '--get') {
      forceGet = true;
      continue;
    }

    // Ignore common no-arg flags
    if (
      [
        '-L',
        '--location',
        '-k',
        '--insecure',
        '-s',
        '--silent',
        '-S',
        '--show-error',
        '-i',
        '--include',
        '-v',
        '--verbose',
        '--compressed',
        '--http2',
      ].includes(token)
    ) {
      continue;
    }

    // Skip unknown flags taking an argument (e.g., --connect-timeout 10, -m 30, -o out.json)
    if (['--connect-timeout', '-m', '--max-time', '-o', '--output', '--proxy', '-x'].includes(token)) {
      i++;
      continue;
    }

    // Positional URL
    if (!token.startsWith('-') && !rawUrl) {
      if (/^(https?:\/\/|\{\{|localhost|127\.0\.0\.1|\/)/i.test(token) || token.includes('.')) {
        rawUrl = token;
      }
    }
  }

  result.rawUrl = rawUrl;

  if (rawUrl) {
    // Preserve {{variables}} safely when extracting query parameters
    const qIdx = rawUrl.indexOf('?');
    if (qIdx > -1) {
      const basePart = rawUrl.slice(0, qIdx);
      const queryPart = rawUrl.slice(qIdx + 1).split('#')[0];
      result.url = basePart;
      if (queryPart) {
        queryPart.split('&').forEach((pair) => {
          if (!pair) return;
          const eqIdx = pair.indexOf('=');
          if (eqIdx > -1) {
            const k = safeDecode(pair.slice(0, eqIdx));
            const v = safeDecode(pair.slice(eqIdx + 1));
            result.queryParams.push({ key: k, value: v, description: '', enabled: true });
          } else {
            result.queryParams.push({ key: safeDecode(pair), value: '', description: '', enabled: true });
          }
        });
      }
    } else {
      result.url = rawUrl;
    }
  }

  // Handle Body
  if (dataParts.length > 0) {
    if (forceGet) {
      dataParts.forEach((part) => {
        const eqIdx = part.indexOf('=');
        if (eqIdx > -1) {
          result.queryParams.push({
            key: part.slice(0, eqIdx),
            value: part.slice(eqIdx + 1),
            description: '',
            enabled: true,
          });
        }
      });
    } else {
      const joined = dataParts.join('&');
      const contentTypeHeader = result.headers.find((h) => h.key.toLowerCase() === 'content-type');
      const ctVal = (contentTypeHeader?.value || '').toLowerCase();

      if (isUrlEncoded || ctVal.includes('application/x-www-form-urlencoded')) {
        result.bodyType = 'x-www-form-urlencoded';
        result.body = joined;
      } else {
        const singleBody = dataParts.length === 1 ? dataParts[0] : joined;
        try {
          const parsedJson = JSON.parse(singleBody);
          result.bodyType = 'json';
          // Reformatting would round integers above 2^53, so leave those bodies as written.
          result.body = /\d{16,}/.test(singleBody) ? singleBody : JSON.stringify(parsedJson, null, 2);
        } catch {
          result.bodyType = ctVal.includes('json') ? 'json' : 'raw';
          result.body = singleBody;
        }
      }
    }
  }

  if (formFields.length > 0) {
    result.bodyType = 'form-data';
    result.body = JSON.stringify(formFields);
    // The boundary in a copied Content-Type header never matches the new body.
    result.headers = result.headers.filter((h) => h.key.toLowerCase() !== 'content-type');
  }
  if (digest && result.auth?.type === 'basic') result.auth = { ...result.auth, type: 'digest' };

  // Determine Method
  if (explicitMethod) {
    result.method = explicitMethod;
  } else if (forceGet) {
    result.method = 'GET';
  } else if (dataParts.length > 0 || formFields.length > 0) {
    result.method = 'POST';
  } else {
    result.method = 'GET';
  }

  // Auto-detect Bearer Auth if Authorization header is present (keep header intact as well for transparency)
  const authHeader = result.headers.find((h) => h.key.toLowerCase() === 'authorization');
  if (authHeader && /^bearer\s+/i.test(authHeader.value) && result.auth?.type === 'none') {
    result.auth = {
      type: 'bearer',
      token: authHeader.value.replace(/^bearer\s+/i, '').trim(),
    };
  }

  if (!result.name) {
    const shortPath = result.url.replace(/^https?:\/\/[^/]+/i, '') || result.url || '/endpoint';
    result.name = `${result.method} ${shortPath.slice(0, 60)}`;
  }

  return result;
}

/** Accepts the stored JSON field list or the "name=value" display form. */
function formLines(body: string): string[] {
  try {
    const fields = JSON.parse(body);
    if (Array.isArray(fields)) {
      return fields.filter((f) => f?.key && f.enabled !== false).map((f) => `${f.key}=${f.type === 'file' ? `@${f.fileName || 'file'}` : f.value ?? ''}`);
    }
  } catch {}
  return body.split('\n').filter(Boolean);
}

/**
 * Build a clean, runnable Postman-compatible cURL command from any APIForge request object.
 */
export function buildCurlFromRequest(req: {
  method?: string;
  url: string;
  headers?: Array<{ key: string; value: string; enabled?: boolean }> | Record<string, string>;
  queryParams?: Array<{ key: string; value: string; enabled?: boolean }>;
  bodyType?: string;
  body?: any;
  auth?: any;
}): string {
  const method = (req.method || 'GET').toUpperCase();
  let finalUrl = (req.url || '').trim();

  // Merge active queryParams if not already identical in URL
  if (Array.isArray(req.queryParams) && req.queryParams.length > 0) {
    const activeParams = req.queryParams.filter((p) => p && p.enabled !== false && p.key && p.key.trim());
    if (activeParams.length > 0) {
      const existingQuery = finalUrl.includes('?') ? finalUrl.split('?')[1] : '';
      const existingKeys = new Set(
        existingQuery
          .split('&')
          .filter(Boolean)
          .map((pair) => safeDecode(pair.split('=')[0]))
      );
      const toAppend = activeParams
        .filter((p) => !existingKeys.has(p.key.trim()))
        .map((p) => `${encodeURIComponent(p.key.trim())}=${encodeURIComponent(p.value ?? '')}`);

      if (toAppend.length > 0) {
        finalUrl += (finalUrl.includes('?') ? '&' : '?') + toAppend.join('&');
      }
    }
  }

  // Handle API Key in Query if configured
  if (req.auth?.type === 'apiKey' && req.auth.in === 'query' && req.auth.key && req.auth.value) {
    const joiner = finalUrl.includes('?') ? '&' : '?';
    if (!finalUrl.includes(`${encodeURIComponent(req.auth.key)}=`)) {
      finalUrl += `${joiner}${encodeURIComponent(req.auth.key)}=${encodeURIComponent(req.auth.value)}`;
    }
  }

  const lines: string[] = [`curl --location --request ${method} '${finalUrl.replace(/'/g, "'\\''")}'`];

  const headerMap = new Map<string, { key: string; value: string }>();
  if (Array.isArray(req.headers)) {
    req.headers.forEach((h) => {
      if (h && h.enabled !== false && h.key && h.key.trim()) {
        headerMap.set(h.key.trim().toLowerCase(), { key: h.key.trim(), value: String(h.value ?? '') });
      }
    });
  } else if (req.headers && typeof req.headers === 'object') {
    Object.entries(req.headers).forEach(([k, v]) => {
      if (k && v !== undefined && v !== null && k.toLowerCase() !== 'user-agent') {
        headerMap.set(k.trim().toLowerCase(), { key: k.trim(), value: String(v) });
      }
    });
  }

  // Inject Auth headers if not already present
  if (req.auth?.type === 'bearer' && req.auth.token && !headerMap.has('authorization')) {
    headerMap.set('authorization', { key: 'Authorization', value: `Bearer ${req.auth.token}` });
  } else if (req.auth?.type === 'basic' && req.auth.username && !headerMap.has('authorization')) {
    const b64 =
      typeof Buffer !== 'undefined'
        ? Buffer.from(`${req.auth.username}:${req.auth.password || ''}`).toString('base64')
        : btoa(`${req.auth.username}:${req.auth.password || ''}`);
    headerMap.set('authorization', { key: 'Authorization', value: `Basic ${b64}` });
  } else if (req.auth?.type === 'apiKey' && req.auth.in !== 'query' && req.auth.key && req.auth.value) {
    if (!headerMap.has(req.auth.key.toLowerCase())) {
      headerMap.set(req.auth.key.toLowerCase(), { key: req.auth.key, value: req.auth.value });
    }
  }

  // Ensure Content-Type if JSON body is present
  const hasBody =
    req.body !== undefined &&
    req.body !== null &&
    String(req.body).trim() !== '' &&
    req.bodyType !== 'none' &&
    !['GET', 'HEAD'].includes(method);

  if (hasBody && req.bodyType === 'json' && !headerMap.has('content-type')) {
    headerMap.set('content-type', { key: 'Content-Type', value: 'application/json' });
  } else if (hasBody && req.bodyType === 'x-www-form-urlencoded' && !headerMap.has('content-type')) {
    headerMap.set('content-type', { key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
  }

  // cURL generates its own multipart boundary.
  if (req.bodyType === 'form-data') headerMap.delete('content-type');

  headerMap.forEach(({ key, value }) => {
    const safeVal = value.replace(/'/g, "'\\''");
    lines.push(`  --header '${key}: ${safeVal}'`);
  });

  if (hasBody) {
    const rawStr = typeof req.body === 'object' ? JSON.stringify(req.body, null, 2) : String(req.body);
    if (req.bodyType === 'form-data') {
      formLines(rawStr).forEach((field) => lines.push(`  --form '${field.replace(/'/g, "'\\''")}'`));
    } else if (req.bodyType === 'binary') {
      const name = /"fileName":"([^"]*)"/.exec(rawStr)?.[1] ?? /\[binary: (.*)\]/.exec(rawStr)?.[1] ?? 'file';
      lines.push(`  --data-binary '@${name.replace(/'/g, "'\\''")}'`);
    } else if (rawStr.trim()) {
      const safeBody = rawStr.replace(/'/g, "'\\''");
      lines.push(`  --data-raw '${safeBody}'`);
    }
  }

  return lines.join(' \\\n');
}

/**
 * Split and parse a script containing one or multiple cURL commands.
 */
export function parseMultipleCurls(scriptText: string): ParsedCurl[] {
  if (!scriptText || typeof scriptText !== 'string') return [];

  const cleaned = scriptText
    .replace(/```(?:bash|sh|curl|shell)?/gi, '')
    .replace(/```/g, '')
    .trim();

  // Split whenever a new line (optionally preceded by a # comment) starts with `curl `
  const blocks: string[] = [];
  const lines = cleaned.split(/\r?\n/);
  let currentBlock: string[] = [];
  let pendingComment = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed && currentBlock.length === 0) continue;

    if (trimmed.startsWith('#') && currentBlock.length === 0) {
      pendingComment = trimmed;
      continue;
    }

    if (/^curl(?:\.exe)?\s+/i.test(trimmed)) {
      if (currentBlock.length > 0) {
        blocks.push(currentBlock.join('\n'));
        currentBlock = [];
      }
      if (pendingComment) {
        currentBlock.push(pendingComment);
        pendingComment = '';
      }
      currentBlock.push(line);
    } else if (currentBlock.length > 0) {
      currentBlock.push(line);
    }
  }

  if (currentBlock.length > 0) {
    blocks.push(currentBlock.join('\n'));
  }

  if (blocks.length === 0 && cleaned.length > 0) {
    blocks.push(cleaned);
  }

  return blocks
    .map((b) => parseCurlCommand(b))
    .filter((p) => Boolean(p.url));
}

/**
 * The auth of a request after its cURL text was edited. Inherited auth and types such as JWT or OAuth never
 * appear in the command, so a command without credentials must not erase them.
 */
export function authAfterCurlEdit(parsed: { auth?: any; headers: Array<{ key: string }> }, previous: any) {
  if ((parsed.auth?.type ?? 'none') !== 'none' || parsed.headers.some((h) => h.key.toLowerCase() === 'authorization')) return parsed.auth;
  const invisible = !!previous?.type && !['none', 'bearer', 'basic', 'apiKey'].includes(previous.type);
  return invisible ? previous : { type: 'none' };
}
