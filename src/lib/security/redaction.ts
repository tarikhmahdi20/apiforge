export const REDACTED = '[REDACTED]';

const SECRET_KEY =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-?key|x-auth-token|x-amz-security-token|password|passwd|pwd|secret|client_?secret|access_?token|refresh_?token|id_?token|auth_?token|session_?token|bearer_?token|private_?key|token|jwt)$/i;
const SECRET_NAME = /(password|passwd|secret|token|api_?-?key|private_?-?key|credential|jwt)/i;

export const isSecretName = (name: string) => SECRET_KEY.test(name) || SECRET_NAME.test(name);

const PATTERNS: Array<[RegExp, string]> = [
  [/\b(Bearer|Basic|Digest)\s+[A-Za-z0-9+/_=.~-]{8,}/gi, `$1 ${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED],
  [/([?&](?:token|access_token|auth_?token|api_?key|jwt|password|secret|client_secret)=)[^&\s"'#]+/gi, `$1${REDACTED}`],
  [/((?:x-api-key|x-auth-token|cookie|set-cookie|x-amz-security-token)\s*:\s*)[^'"\r\n]+/gi, `$1${REDACTED}`],
];

export function redactText(text: string, knownSecrets: string[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join(REDACTED);
  }
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/** Deep-copies `value`, masking secret-named fields, credential patterns and known secret values. */
export function redact<T>(value: T, knownSecrets: string[] = []): T {
  const visit = (node: any, key?: string): any => {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') {
      if (key && SECRET_KEY.test(key) && node) return REDACTED;
      return redactText(node, knownSecrets);
    }
    if (Array.isArray(node)) return node.map((n) => visit(n));
    if (typeof node === 'object') {
      // Header/variable rows: { key: 'Authorization', value: '...' }
      if (typeof node.key === 'string' && typeof node.value === 'string' && isSecretName(node.key)) {
        return { ...node, value: REDACTED };
      }
      return Object.fromEntries(
        Object.entries(node).map(([k, v]) => {
          // Captured variables: { token: { value: '...', source: '...' } }
          if (isSecretName(k) && v && typeof v === 'object' && 'source' in v && 'value' in v) {
            return [k, { ...v, value: REDACTED }];
          }
          return [k, visit(v, k)];
        })
      );
    }
    return node;
  };
  return visit(value);
}
