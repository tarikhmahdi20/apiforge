import type { DiffItem } from './diff-engine';

export interface ParityVerdict {
  verdict: 'EXACT MATCH' | 'SEMANTIC MATCH' | 'ERROR PARITY' | 'VALUE DRIFT' | 'SCHEMA DRIFT' | 'STATUS MISMATCH';
  badgeClass: string;
  findingAudit: string;
  /** The only thing that decides whether an endpoint counts as matched. */
  matched: boolean;
}

/** `isMatch` is the comparison mode's own decision; a verdict never overrules it. */
export function parityVerdict(baselineStatus: number, targetStatus: number, comparison: { diffs: DiffItem[]; isMatch: boolean }): ParityVerdict {
  const mismatch = (findingAudit: string): ParityVerdict => ({ verdict: 'STATUS MISMATCH', badgeClass: 'v-mismatch', findingAudit, matched: false });
  if (!baselineStatus || !targetStatus) {
    return mismatch(`Connection/Network error: Baseline=${baselineStatus || 'ERR'} vs Target=${targetStatus || 'ERR'}`);
  }
  if (baselineStatus !== targetStatus) return mismatch(`HTTP status divergence: Baseline=${baselineStatus} vs Target=${targetStatus}`);

  const diffs = comparison.diffs.filter((d) => d.type !== 'RESPONSE_TIME_DIFF');
  const paths = (list: DiffItem[]) => [...new Set(list.map((d) => d.path))].slice(0, 3).join(', ');
  if (comparison.isMatch) {
    if (baselineStatus >= 400) {
      return { verdict: 'ERROR PARITY', badgeClass: 'v-parity', findingAudit: `Both returned HTTP ${targetStatus} with a matching error response`, matched: true };
    }
    if (diffs.length === 0) return { verdict: 'EXACT MATCH', badgeClass: 'v-exact', findingAudit: `Status ${baselineStatus}, no differences found`, matched: true };
    return { verdict: 'SEMANTIC MATCH', badgeClass: 'v-semantic', findingAudit: `Status ${targetStatus}, ${diffs.length} difference(s) that this mode accepts (${paths(diffs)})`, matched: true };
  }
  const critical = diffs.filter((d) => d.severity === 'CRITICAL');
  if (critical.length) {
    return { verdict: 'SCHEMA DRIFT', badgeClass: 'v-mismatch', findingAudit: `Both returned HTTP ${targetStatus}, but ${critical.length} schema or type difference(s) found (${paths(critical)})`, matched: false };
  }
  return { verdict: 'VALUE DRIFT', badgeClass: 'v-mismatch', findingAudit: `Both returned HTTP ${targetStatus}, but ${diffs.length} value(s) differ (${paths(diffs)})`, matched: false };
}
