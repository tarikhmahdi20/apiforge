import { v4 as uuidv4 } from 'uuid';

export interface VariableMap {
  [key: string]: string;
}

export interface VariableReference {
  key: string;
  isDynamic: boolean;
  resolved: boolean;
  value?: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DYNAMIC_GENERATORS: Record<string, () => string> = {
  $uuid: () => uuidv4(),
  $guid: () => uuidv4(),
  $timestamp: () => Math.floor(Date.now() / 1000).toString(),
  $isoTimestamp: () => new Date().toISOString(),
  $epoch: () => Date.now().toString(),
  $randomEmail: () => `user_${Math.floor(1000 + Math.random() * 9000)}@example.com`,
  $randomNumber: () => Math.floor(1000 + Math.random() * 9000).toString(),
  $randomInt: () => Math.floor(Math.random() * 1000).toString(),
  $randomBoolean: () => (Math.random() > 0.5 ? 'true' : 'false'),
  $randomPhone: () => `+1555${Math.floor(1000000 + Math.random() * 9000000)}`,
  $randomString: () => Math.random().toString(36).substring(2, 12),
  $randomName: () => {
    const names = ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Sam', 'Avery'];
    return names[Math.floor(Math.random() * names.length)];
  },
};

export function replaceVariables(text: string, variables: VariableMap = {}): string {
  if (!text || typeof text !== 'string') return text;

  let result = text;

  // 1. Replace built-in dynamic variables (e.g. {{$uuid}}, {{$isoTimestamp}})
  Object.entries(DYNAMIC_GENERATORS).forEach(([dynKey, generator]) => {
    const regex = new RegExp(`\\{\\{\\s*${escapeRegExp(dynKey)}\\s*\\}\\}`, 'g');
    result = result.replace(regex, () => generator());
  });

  // Also preserve legacy {{$timestamp}} ISO behavior if used alongside $isoTimestamp
  result = result.replace(/\{\{\s*\$isoDate\s*\}\}/g, () => new Date().toISOString().split('T')[0]);

  // 2. Replace user-defined environment/collection/runtime variables {{varName}}
  // Use function replacer () => val so '$' characters in secrets/tokens are never mangled
  Object.keys(variables).forEach((key) => {
    if (!key) return;
    const regex = new RegExp(`\\{\\{\\s*${escapeRegExp(key)}\\s*\\}\\}`, 'g');
    const val = variables[key] ?? '';
    result = result.replace(regex, () => String(val));
  });

  return result;
}

export function extractVariableReferences(text: string, variables: VariableMap = {}): VariableReference[] {
  if (!text || typeof text !== 'string') return [];

  const refs: VariableReference[] = [];
  const seen = new Set<string>();
  const regex = /\{\{\s*([^}\s]+)\s*\}\}/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const key = match[1].trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);

    if (key.startsWith('$')) {
      const isSupported = key in DYNAMIC_GENERATORS || key === '$isoDate';
      refs.push({
        key,
        isDynamic: true,
        resolved: isSupported,
        value: isSupported ? '(Dynamic Runtime Value)' : undefined,
      });
    } else {
      const hasVar = Object.prototype.hasOwnProperty.call(variables, key);
      refs.push({
        key,
        isDynamic: false,
        resolved: hasVar,
        value: hasVar ? variables[key] : undefined,
      });
    }
  }

  return refs;
}
