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
    | 'greaterThan'
    | 'exists'
    | 'notExists'
    | 'matches'
    | string;
  expected: string;
}

export interface AssertionResult {
  rule: AssertionRule;
  passed: boolean;
  actual?: string;
  message: string;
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
          const numActual = response.statusCode;
          const numExp = Number(rule.expected);
          if (op === 'equals') passed = actual === String(rule.expected).trim();
          else if (op === 'notEquals') passed = actual !== String(rule.expected).trim();
          else if (op === 'lessThan') passed = !Number.isNaN(numExp) && numActual < numExp;
          else if (op === 'greaterThan') passed = !Number.isNaN(numExp) && numActual > numExp;
          else if (op === 'contains') passed = actual.includes(rule.expected);
          break;
        }

        case 'responsetime': {
          actual = `${response.responseTime}ms`;
          const expectedMs = parseInt(rule.expected, 10);
          if (op === 'lessThan') passed = response.responseTime < expectedMs;
          else if (op === 'greaterThan') passed = response.responseTime > expectedMs;
          else if (op === 'equals') passed = response.responseTime === expectedMs;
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
          const hasMatch = Array.isArray(pathResult) && pathResult.length > 0 && pathResult[0] !== undefined;
          actual = hasMatch
            ? typeof pathResult[0] === 'object'
              ? JSON.stringify(pathResult[0])
              : String(pathResult[0])
            : '';

          if (op === 'exists') passed = hasMatch;
          else if (op === 'notExists') passed = !hasMatch;
          else if (op === 'equals') passed = actual === rule.expected;
          else if (op === 'notEquals') passed = actual !== rule.expected;
          else if (op === 'contains') passed = actual.includes(rule.expected);
          else if (op === 'notContains') passed = !actual.includes(rule.expected);
          else if (op === 'greaterThan') passed = Number(actual) > Number(rule.expected);
          else if (op === 'lessThan') passed = Number(actual) < Number(rule.expected);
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

    const targetLabel = rule.target || rule.path ? ` (${rule.target || rule.path})` : '';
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
