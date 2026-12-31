import { expect, it } from 'vitest';
import { compareResponses, type ComparisonConfig } from '@/lib/diff-engine';
import { parityVerdict } from '@/lib/parity-verdict';

const run = (mode: ComparisonConfig['mode'], a: unknown, b: unknown, statusA = 200, statusB = statusA) => {
  const res = (statusCode: number, body: unknown) => ({ statusCode, body, headers: {}, responseTime: 1 });
  const { verdict, matched } = parityVerdict(statusA, statusB, compareResponses(res(statusA, a), res(statusB, b), { mode, ignoredFields: ['updatedAt'] }));
  return [verdict, matched];
};
it('treats a changed value or list length as a difference in EXACT and VALUE mode', () => {
  expect(run('EXACT', { price: 10 }, { price: 99 })).toEqual(['VALUE DRIFT', false]);
  expect(run('VALUE', { price: 10 }, { price: 99 })).toEqual(['VALUE DRIFT', false]);
  expect(run('EXACT', [1, 2], [1])).toEqual(['VALUE DRIFT', false]);
  expect(run('EXACT', { a: 1 }, { a: 1, b: 2 })).toEqual(['VALUE DRIFT', false]);
});
it('accepts what the looser modes allow', () => {
  expect(run('FLEXIBLE', { price: 10 }, { price: 99 })).toEqual(['SEMANTIC MATCH', true]);
  expect(run('STRUCTURAL', { price: 10 }, { price: 99 })[1]).toBe(true);
  expect(run('EXACT', { a: 1, updatedAt: 1 }, { a: 1, updatedAt: 2 })).toEqual(['EXACT MATCH', true]);
});
it('never matches different types, statuses or failed connections', () => {
  expect(run('FLEXIBLE', { a: 1 }, { a: '1' })).toEqual(['SCHEMA DRIFT', false]);
  expect(run('FLEXIBLE', {}, {}, 200, 201)).toEqual(['STATUS MISMATCH', false]);
  expect(run('FLEXIBLE', {}, {}, 404, 500)).toEqual(['STATUS MISMATCH', false]);
  expect(run('FLEXIBLE', {}, {}, 0)).toEqual(['STATUS MISMATCH', false]);
});
it('compares the content of error responses too', () => {
  expect(run('EXACT', { error: 'x' }, { error: 'x' }, 404)).toEqual(['ERROR PARITY', true]);
  expect(run('EXACT', { error: 'x' }, { error: 'y' }, 404)).toEqual(['VALUE DRIFT', false]);
});
