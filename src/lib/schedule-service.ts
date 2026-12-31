import type { Schedule } from '@prisma/client';
import { nextRun } from './cron';
import { RunError } from './errors';
import { sendHttp } from './http/transport';
import { prisma } from './prisma';
import { executeRun, prepareRun, type RunOptions } from './run-service';
import { redactText } from './security/redaction';

const TICK_MS = 15_000;
const state = globalThis as unknown as { apiforgeScheduler?: NodeJS.Timeout; apiforgeActiveSchedules?: Set<string> };
const active = (state.apiforgeActiveSchedules ??= new Set());

type Target = Pick<Schedule, 'workspaceId' | 'collectionId' | 'suiteId' | 'environmentId'> & { options?: unknown };

/** Only known options are taken over, so a stored schedule cannot smuggle in others. */
export function scheduleRunOptions(s: Target): RunOptions {
  const o = (s.options ?? {}) as Record<string, unknown>;
  return {
    workspaceId: s.workspaceId, collectionId: s.collectionId ?? undefined, suiteId: s.suiteId ?? undefined, environmentId: s.environmentId,
    contractSpecId: o.contractSpecId ? String(o.contractSpecId) : undefined, allowSelfSignedSsl: o.allowSelfSignedSsl === true, timeoutMs: Number(o.timeoutMs) || undefined,
    confirmProduction: o.confirmProduction === true, blockDestructive: o.blockDestructive === true,
  };
}

/** Runs one schedule now, records the outcome, sends the alert and trims this schedule's old runs. */
export async function runSchedule(id: string) {
  const schedule = await prisma.schedule.findUnique({ where: { id } });
  if (!schedule) throw new RunError('Schedule not found', 404);
  if (active.has(id)) throw new RunError('This schedule is already running', 409);
  active.add(id);
  try {
    let status = 'ERROR';
    let message = '';
    let run: Awaited<ReturnType<typeof executeRun>>['testRun'] | null = null;
    try {
      const options = { ...scheduleRunOptions(schedule), runName: `Scheduled: ${schedule.name}` };
      run = (await executeRun(options, await prepareRun(options), { scheduleId: id })).testRun;
      status = run.status;
      message = `${run.passedTests} of ${run.totalTests} passed`;
    } catch (err: any) {
      // A run that cannot start must be as visible as one that fails.
      message = redactText(String(err?.message ?? err));
    }
    if (schedule.webhookUrl && shouldNotify(schedule.notifyOn, schedule.lastStatus, status)) {
      const failure = await notify(schedule.webhookUrl, schedule, status, message, run);
      if (failure) message += `. The alert could not be sent: ${failure}`;
    }
    await prisma.schedule.updateMany({ where: { id }, data: { lastRunAt: new Date(), lastStatus: status, lastMessage: message } });
    const old = await prisma.testRun.findMany({ where: { scheduleId: id }, orderBy: { createdAt: 'desc' }, skip: Math.max(1, schedule.keepRuns), select: { id: true } });
    if (old.length) await prisma.testRun.deleteMany({ where: { id: { in: old.map((r) => r.id) }, scheduleId: id } });
    return { status, message, testRunId: run?.id ?? null };
  } finally {
    active.delete(id);
  }
}

export function shouldNotify(notifyOn: string, previous: string | null, status: string): boolean {
  if (notifyOn === 'always') return true;
  if (notifyOn === 'change') return previous === null ? status !== 'COMPLETED' : previous !== status;
  return status !== 'COMPLETED';
}

/** `text` suits Slack, Teams and Mattermost, `content` suits Discord. No request or response data is included. */
async function notify(url: string, schedule: Schedule, status: string, message: string, run: { id: string; results?: Array<{ status: string; requestName: string }> } | null): Promise<string | null> {
  const failures = (run?.results ?? []).filter((r) => r.status === 'FAILED').map((r) => r.requestName).slice(0, 10);
  const text = `APIForge: "${schedule.name}" ${status === 'COMPLETED' ? 'passed' : status === 'FAILED' ? 'failed' : 'could not run'}. ${message}${failures.length ? `\nFailed: ${failures.join(', ')}` : ''}`;
  try {
    const res = await sendHttp({
      method: 'POST', url, headers: { 'Content-Type': 'application/json', 'User-Agent': 'APIForge/2.0' }, timeoutMs: 10_000, followRedirects: false,
      body: JSON.stringify({ text, content: text, schedule: { id: schedule.id, name: schedule.name }, status, testRunId: run?.id ?? null, failures }),
    });
    return res.status < 300 ? null : `the webhook answered ${res.status}`;
  } catch (err: any) {
    return err?.code || 'network error';
  }
}

/** Claims every due schedule by moving its next time forward, so two server processes never both run it. */
export async function runDueSchedules(now = new Date()) {
  const due = await prisma.schedule.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, select: { id: true, cron: true, nextRunAt: true } });
  const claimed: string[] = [];
  for (const s of due) {
    const { count } = await prisma.schedule.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt, enabled: true }, data: { nextRunAt: nextRun(s.cron, now) } });
    if (count) claimed.push(s.id);
  }
  await Promise.all(claimed.map((id) => runSchedule(id).catch((err) => console.error('[schedule]', id, err?.message))));
  return claimed;
}

export function startScheduler() {
  if (state.apiforgeScheduler || process.env.APIFORGE_SCHEDULER === 'off') return;
  let failing = false;
  state.apiforgeScheduler = setInterval(() => {
    runDueSchedules().then(() => (failing = false), (err) => {
      // The database may be down for a while; one line is enough.
      if (!failing) console.error('[schedule] Could not check for due schedules:', err?.message);
      failing = true;
    });
  }, TICK_MS);
  state.apiforgeScheduler.unref();
}
