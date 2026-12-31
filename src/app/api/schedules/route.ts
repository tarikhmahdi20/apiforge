import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/api-response';
import { nextRun } from '@/lib/cron';
import { RunError } from '@/lib/errors';
import { prisma } from '@/lib/prisma';
import { prepareRun } from '@/lib/run-service';
import { scheduleRunOptions } from '@/lib/schedule-service';
import { assertUrlAllowed } from '@/lib/security/network-policy';

/** The webhook address is a credential, so only its host is ever returned. */
function present<T extends { webhookUrl: string }>({ webhookUrl, ...rest }: T) {
  let webhookHost = '';
  try {
    webhookHost = webhookUrl && new URL(webhookUrl).host;
  } catch {}
  return { ...rest, webhookHost };
}

export async function GET(req: Request) {
  try {
    const workspaceId = new URL(req.url).searchParams.get('workspaceId') || 'default-workspace-id';
    const rows = await prisma.schedule.findMany({
      where: { workspaceId }, orderBy: { createdAt: 'desc' },
      include: { testRuns: { take: 10, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, passRate: true, createdAt: true } } },
    });
    return NextResponse.json(rows.map(present));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const { id, workspaceId = 'default-workspace-id', confirmProduction, ...input } = await req.json();
    const existing = id ? await prisma.schedule.findUnique({ where: { id } }) : null;
    if (id && !existing) throw new RunError('Schedule not found', 404);
    const merged = { cron: '0 9 * * *', enabled: true, notifyOn: 'failure', keepRuns: 100, options: {}, name: '', collectionId: null, suiteId: null, environmentId: null, ...existing, ...input };
    const data = {
      name: String(merged.name).trim(), cron: String(merged.cron).trim(), enabled: merged.enabled !== false, collectionId: merged.collectionId || null, suiteId: merged.suiteId || null,
      environmentId: merged.environmentId || null, notifyOn: String(merged.notifyOn), keepRuns: Math.min(5000, Math.max(1, Math.floor(Number(merged.keepRuns)) || 100)),
      options: { ...(merged.options as object), ...(confirmProduction ? { confirmProduction: true } : {}) },
    };
    if (!data.name) throw new RunError('Enter a name for the schedule');
    if (!data.collectionId === !data.suiteId) throw new RunError('Choose either a collection or a test suite');
    if (!['failure', 'change', 'always'].includes(data.notifyOn)) throw new RunError('Unknown alert setting');
    // Changing what or where it runs needs a fresh confirmation; an old one covered something else.
    const retargeted = existing && (['collectionId', 'suiteId', 'environmentId'] as const).some((k) => existing[k] !== data[k]);
    if (retargeted && !confirmProduction) delete (data.options as Record<string, unknown>).confirmProduction;
    let next: Date;
    try {
      next = nextRun(data.cron);
    } catch (err: any) {
      throw new RunError(err.message);
    }
    if (input.webhookUrl) assertUrlAllowed(input.webhookUrl);
    // Finds missing targets and asks for the production confirmation now, not at three in the morning.
    // Pausing must stay possible when the target is gone.
    if (data.enabled) await prepareRun(scheduleRunOptions({ ...data, workspaceId: existing?.workspaceId ?? workspaceId }));

    const write = { ...data, nextRunAt: data.enabled ? next : null, ...(input.webhookUrl !== undefined && { webhookUrl: String(input.webhookUrl).trim() }) };
    const saved = existing ? await prisma.schedule.update({ where: { id }, data: write }) : await prisma.schedule.create({ data: { ...write, workspaceId } });
    await prisma.auditLog.create({ data: { workspaceId: saved.workspaceId, action: existing ? 'UPDATE_SCHEDULE' : 'CREATE_SCHEDULE', target: saved.name, details: { scheduleId: saved.id, cron: saved.cron, enabled: saved.enabled } } });
    return NextResponse.json(present(saved), { status: existing ? 200 : 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!id) throw new RunError('Schedule id is required');
    const gone = await prisma.schedule.delete({ where: { id } });
    await prisma.auditLog.create({ data: { workspaceId: gone.workspaceId, action: 'DELETE_SCHEDULE', target: gone.name, details: { scheduleId: id } } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
