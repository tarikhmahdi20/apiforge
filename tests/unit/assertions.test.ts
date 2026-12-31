import { describe, expect, it } from 'vitest';
import { evaluateAssertions } from '@/lib/assertions-engine';

const body = { items: [{ price: 10, name: 'a' }, { price: 20, name: 'b' }], empty: [], zero: 0, nothing: null, blank: '' };
const check = (path: string, operator: string, expected = '', match?: 'every' | 'any') =>
  evaluateAssertions({ statusCode: 200, responseTime: 5, headers: {}, body }, [{ type: 'jsonpath', path, operator, expected, match }])[0];
const passes = (...args: Parameters<typeof check>) => check(...args).passed;

describe('JSONPath checks', () => {
  it('fail when the field is missing, whatever the comparison', () => {
    for (const op of ['equals', 'notEquals', 'contains', 'notContains', 'lessThan', 'lessOrEqual', 'greaterThan', 'greaterOrEqual', 'matches', 'hasType']) {
      expect(check('$.missing', op, '100'), op).toMatchObject({ passed: false, message: expect.stringContaining('does not exist') });
    }
    expect(passes('$.missing', 'notExists')).toBe(true);
  });
  it('does not treat null or empty text as the number 0', () => {
    expect([passes('$.nothing', 'lessThan', '5'), passes('$.blank', 'lessThan', '5'), passes('$.zero', 'lessThan', '5')]).toEqual([false, false, true]);
  });
  it('compares inclusively, by type and by pattern', () => {
    expect([passes('$.items[0].price', 'greaterOrEqual', '10'), passes('$.items[0].price', 'lessOrEqual', '9')]).toEqual([true, false]);
    expect([passes('$.nothing', 'hasType', 'null'), passes('$.items', 'hasType', 'array'), passes('$.zero', 'hasType', 'integer'), passes('$.zero', 'hasType', 'string')]).toEqual([true, true, true, false]);
    expect(passes('$.items[0].name', 'matches', '^[ab]$')).toBe(true);
  });
  it('counts items', () => {
    expect([passes('$.items', 'countEquals', '2'), passes('$.items[*]', 'countEquals', '2'), passes('$.empty', 'countEquals', '0'), passes('$.items', 'countAtLeast', '3'), passes('$.items', 'countAtMost', '2')]).toEqual([true, true, true, false, true]);
  });
  it('checks every or any value and names the one that failed', () => {
    expect(passes('$.items[*].price', 'greaterThan', '5', 'every')).toBe(true);
    expect(check('$.items[*].price', 'lessThan', '15', 'every')).toMatchObject({ passed: false, actual: '20 (value 2 of 2)' });
    expect([passes('$.items[*].price', 'equals', '20', 'any'), passes('$.items[*].price', 'equals', '30', 'any'), passes('$.empty[*].price', 'equals', '1', 'every')]).toEqual([true, false, false]);
  });
});
it('supports inclusive status checks', () => {
  const status = (operator: string, expected: string) => evaluateAssertions({ statusCode: 200, responseTime: 5, headers: {}, body }, [{ type: 'status', operator, expected }])[0].passed;
  expect([status('greaterOrEqual', '200'), status('lessOrEqual', '199'), status('lessThan', '')]).toEqual([true, false, false]);
});
