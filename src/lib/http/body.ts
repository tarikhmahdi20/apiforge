import crypto from 'crypto';
import { replaceVariables } from '../variable-replacer';

export interface FormField {
  key: string;
  value?: string;
  type?: 'text' | 'file';
  fileName?: string;
  contentType?: string;
  /** Base64 file content. */
  data?: string;
  enabled?: boolean;
}
export interface BuiltBody {
  payload?: Buffer | string;
  contentType?: string;
  /** What to show in history, reports and cURL instead of raw binary. */
  display?: any;
}

const parseJson = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const quote = (s: string) => s.replace(/"/g, '%22').replace(/[\r\n]/g, ' ');

export function buildMultipart(fields: FormField[], vars: Record<string, string>, boundary = `----apiforge${crypto.randomBytes(12).toString('hex')}`): BuiltBody {
  const chunks: Buffer[] = [];
  const display: string[] = [];
  for (const f of fields) {
    if (!f?.key || f.enabled === false) continue;
    const name = quote(replaceVariables(f.key, vars));
    if (f.type === 'file') {
      const type = (f.contentType || 'application/octet-stream').replace(/[\r\n]/g, '');
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${quote(f.fileName || 'file')}"\r\nContent-Type: ${type}\r\n\r\n`), Buffer.from(f.data || '', 'base64'), Buffer.from('\r\n'));
      display.push(`${name}=@${f.fileName || 'file'}`);
    } else {
      const value = replaceVariables(String(f.value ?? ''), vars);
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
      display.push(`${name}=${value}`);
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}`, display: display.join('\n') };
}

export function buildBody(bodyType: string, body: any, vars: Record<string, string>): BuiltBody {
  if (bodyType === 'none' || body === undefined || body === null) return {};
  const text = replaceVariables(typeof body === 'string' ? body : JSON.stringify(body), vars);
  switch (bodyType) {
    case 'json':
      // Sent byte-for-byte as written: re-serialising would corrupt integers above 2^53.
      return text.trim() ? { payload: text, contentType: 'application/json', display: parseJson(text) ?? text } : {};
    case 'xml':
      return { payload: text, contentType: 'application/xml', display: text };
    case 'graphql': {
      const parsed = parseJson(text);
      const envelope = parsed && typeof parsed === 'object' && 'query' in parsed ? parsed : { query: text };
      if (typeof envelope.variables === 'string') envelope.variables = parseJson(envelope.variables) ?? {};
      return { payload: JSON.stringify(envelope), contentType: 'application/json', display: envelope };
    }
    case 'x-www-form-urlencoded': {
      const fields = typeof body === 'string' ? parseJson(body) : body;
      if (fields && typeof fields === 'object') {
        const rows: Array<[string, any]> = Array.isArray(fields)
          ? fields.filter((f) => f?.key && f.enabled !== false).map((f) => [f.key, f.value])
          : Object.entries(fields);
        const encoded = new URLSearchParams(rows.map(([k, v]) => [replaceVariables(k, vars), replaceVariables(String(v ?? ''), vars)])).toString();
        return { payload: encoded, contentType: 'application/x-www-form-urlencoded', display: encoded };
      }
      return { payload: text, contentType: 'application/x-www-form-urlencoded', display: text };
    }
    case 'form-data': {
      const fields = typeof body === 'string' ? parseJson(body) : body;
      if (!Array.isArray(fields)) throw new Error('Form-data body must be a list of fields.');
      return buildMultipart(fields, vars);
    }
    case 'binary': {
      const file = typeof body === 'string' ? parseJson(body) : body;
      if (!file?.data) return {};
      return { payload: Buffer.from(file.data, 'base64'), contentType: file.contentType || 'application/octet-stream', display: `[binary: ${file.fileName || 'file'}]` };
    }
    default:
      return { payload: text, display: text };
  }
}
