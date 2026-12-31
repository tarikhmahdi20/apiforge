import { JSONPath } from 'jsonpath-plus';
import { validateJsonSchema } from './testing/json-schema';

export interface AssertionRule {
  id?: string;
  type: 'status' | 'responseTime' | 'header' | 'jsonpath' | 'jsonPath' | 'bodyContains' | 'regex' | 'jsonSchema' | string;
  target?: string;
  path?: string;
  operator:
    | 'equals'
    | 'notEquals'
    | 'contains'
    | 'notContains'
    | 'lessThan'
    | 'lessOrEqual'
    | 'greaterThan'
    | 'greaterOrEqual'
    | 'hasType'
    | 'countEquals'
    | 'countAtLeast'
    | 'countAtMost'
    | 'exists'
    | 'notExists'
    | 'matches'
    | string;
  expected: string;
  /** For a JSONPath that finds several values: check the first one (default), every one, or at least one. */
  match?: 'first' | 'every' | 'any';
}

export interface AssertionResult {
  rule: AssertionRule;
  passed: boolean;
  actual?: string;
  message: string;
}

/** Numeric comparison. Missing, empty and non-numeric values never satisfy one. */
function compareNumbers(op: string, actual: unknown, expected: unknown): boolean | undefined {
  const [a, b] = [actual, expected].map((v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN));
  const known = !Number.isNaN(a) && !Number.isNaN(b);
  if (op === 'lessThan') return known && a < b;
  if (op === 'lessOrEqual') return known && a <= b;
  if (op === 'greaterThan') return known && a > b;
  if (op === 'greaterOrEqual') return known && a >= b;
  return undefined;
}

const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const show = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

function checkValue(op: string, value: unknown, expected: string): boolean {
  const text = show(value);
  switch (op) {
    case 'equals': return text === expected;
    case 'notEquals': return text !== expected;
    case 'contains': return text.includes(expected);
    case 'notContains': return !text.includes(expected);
    case 'matches': return new RegExp(expected).test(text);
    case 'hasType': return typeOf(value) === expected.trim() || (expected.trim() === 'integer' && Number.isInteger(value));
    default: return compareNumbers(op, value, expected) ?? false;
  }
}

export function evaluateAssertions(
  response: { statusCode: number; responseTime: number; headers: Record<string, string>; body: any },
  assertions: AssertionRule[] = []
): AssertionResult[] {
  if (!assertions || !Array.isArray(assertions) || assertions.length === 0) {
    return [];
  }

  return assertions.map((rule) => {
    let passed = false;
    let actual = '';

    const typeNormalized = (rule.type || 'status').toLowerCase();
    const op = rule.operator || 'equals';

    try {
      switch (typeNormalized) {
        case 'status': {
          actual = String(response.statusCode);
          if (op === 'equals') passed = actual === String(rule.expected).trim();
          else if (op === 'notEquals') passed = actual !== String(rule.expected).trim();
          else if (op === 'contains') passed = actual.includes(rule.expected);
          else passed = compareNumbers(op, response.statusCode, rule.expected) ?? false;
          break;
        }

        case 'responsetime': {
          actual = `${response.responseTime}ms`;
          const expectedMs = parseInt(rule.expected, 10);
          if (op === 'equals') passed = response.responseTime === expectedMs;
          else passed = compareNumbers(op, response.responseTime, expectedMs) ?? false;
          break;
        }

        case 'header': {
          const headerKey = (rule.target || rule.path || '').toLowerCase();
          const matchedEntry = Object.entries(response.headers || {}).find(
            ([k]) => k.toLowerCase() === headerKey
          );
          const headerExists = Boolean(matchedEntry);
          actual = matchedEntry ? matchedEntry[1] : '';

          if (op === 'exists') passed = headerExists;
          else if (op === 'notExists') passed = !headerExists;
          else if (op === 'equals') passed = actual === rule.expected;
          else if (op === 'notEquals') passed = actual !== rule.expected;
          else if (op === 'contains') passed = actual.includes(rule.expected);
          else if (op === 'notContains') passed = !actual.includes(rule.expected);
          break;
        }

        case 'jsonpath': {
          let bodyObj = response.body;
          if (typeof bodyObj === 'string') {
            try {
              bodyObj = JSON.parse(bodyObj);
            } catch {}
          }

          const targetPath = rule.path || rule.target || '$';
          const pathResult =
            bodyObj && typeof bodyObj === 'object'
              ? JSONPath({ path: targetPath, json: bodyObj, eval: 'safe' })
              : [];
          const values: unknown[] = Array.isArray(pathResult) ? pathResult.filter((v) => v !== undefined) : [];
          const hasMatch = values.length > 0;
          actual = hasMatch ? show(values[0]) : '';

          if (op === 'exists') passed = hasMatch;
          else if (op === 'notExists') passed = !hasMatch;
          else if (op.startsWith('count')) {
            // A path to one array counts its items; a path such as $.items[*] counts what it found.
            const count = values.length === 1 && Array.isArray(values[0]) ? values[0].length : values.length;
            const numeric = { countEquals: 'equals', countAtLeast: 'greaterOrEqual', countAtMost: 'lessOrEqual' }[op];
            actual = `${count} item(s)`;
            passed = numeric === 'equals' ? String(rule.expected).trim() === String(count) : compareNumbers(numeric ?? '', count, rule.expected) ?? false;
          } else if (!hasMatch) {
            // "is less than 5" or "does not contain x" says something about a value, so there has to be one.
            actual = 'nothing: the path does not exist in the response';
          } else if (rule.match === 'every') {
            const bad = values.findIndex((v) => !checkValue(op, v, String(rule.expected ?? '')));
            passed = bad < 0;
            actual = passed ? `${values.length} value(s)` : `${show(values[bad])} (value ${bad + 1} of ${values.length})`;
          } else if (rule.match === 'any') {
            passed = values.some((v) => checkValue(op, v, String(rule.expected ?? '')));
            if (!passed) actual = `${values.length} value(s), none matching`;
          } else passed = checkValue(op, values[0], String(rule.expected ?? ''));
          break;
        }

        case 'bodycontains': {
          const bodyStr =
            typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? '');
          actual = bodyStr.length > 120 ? `${bodyStr.slice(0, 120)}...` : bodyStr;
          if (op === 'notContains' || op === 'notEquals') {
            passed = !bodyStr.includes(rule.expected);
          } else {
            passed = bodyStr.includes(rule.expected);
          }
          break;
        }

        case 'regex': {
          const bodyStr =
            typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? '');
          actual = bodyStr.slice(0, 100);
          const reg = new RegExp(rule.expected);
          passed = op === 'notEquals' ? !reg.test(bodyStr) : reg.test(bodyStr);
          break;
        }

        case 'jsonschema': {
          const data = typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
          const outcome = validateJsonSchema(JSON.parse(rule.expected), data);
          passed = outcome.valid;
          actual = outcome.valid ? 'valid' : outcome.errors.join('; ');
          break;
        }

        default:
          actual = `Unknown assertion type "${rule.type}"`;
      }
    } catch (err: any) {
      passed = false;
      actual = `Error: ${err.message}`;
    }

    if (typeNormalized === 'jsonschema') {
      return { rule, passed, actual, message: passed ? 'Passed: response matches JSON schema' : `Failed: JSON schema - ${actual}` };
    }

    const quantifier = typeNormalized === 'jsonpath' && rule.match && rule.match !== 'first' ? `, ${rule.match} value` : '';
    const targetLabel = rule.target || rule.path ? ` (${rule.target || rule.path}${quantifier})` : '';
    return {
      rule,
      passed,
      actual,
      message: passed
        ? `Passed: ${rule.type}${targetLabel} ${op} ${rule.expected ?? ''}`
        : `Failed: ${rule.type}${targetLabel} expected ${op} '${rule.expected ?? ''}', got '${actual}'`,
    };
  });
}
