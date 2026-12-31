import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { evaluateRequest, suppliedToken, tokenMatches } from '@/lib/security/request-guard';
import { ROLE_HEADER, USER_HEADER } from '@/lib/security/roles';

export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

/** The person behind a token. The shared access token always works, so an administrator cannot be locked out. */
async function identify(authorization: string | null, accessToken: string): Promise<{ name: string; role: string } | null> {
  if (accessToken && tokenMatches(authorization, accessToken)) return { name: 'Shared access token', role: 'ADMIN' };
  const token = suppliedToken(authorization);
  if (!token) return null;
  return prisma.user.findFirst({ where: { tokenHash: createHash('sha256').update(token).digest('hex'), disabledAt: null }, select: { name: true, role: true } });
}

export async function middleware(req: NextRequest) {
  const accessToken = process.env.APIFORGE_ACCESS_TOKEN || '';
  const authorization = req.headers.get('authorization');
  const usersEnabled = process.env.APIFORGE_USERS === 'on';
  let user: Awaited<ReturnType<typeof identify>> = null;
  if (usersEnabled) {
    try {
      user = await identify(authorization, accessToken);
    } catch {
      return NextResponse.json({ error: 'Users cannot be checked because the database is unavailable.' }, { status: 503 });
    }
  }
  const result = evaluateRequest(
    {
      method: req.method,
      pathname: req.nextUrl.pathname,
      search: req.nextUrl.search,
      host: req.headers.get('host'),
      origin: req.headers.get('origin'),
      secFetchSite: req.headers.get('sec-fetch-site'),
      authorization,
      role: user?.role ?? null,
    },
    {
      allowedHosts: (process.env.APIFORGE_ALLOWED_HOSTS || '')
        .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
      accessToken,
      usersEnabled,
    }
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: result.challenge ? { 'WWW-Authenticate': 'Basic realm="APIForge"' } : {} }
    );
  }
  const headers = new Headers(req.headers);
  headers.delete(USER_HEADER);
  headers.delete(ROLE_HEADER);
  if (user) {
    headers.set(USER_HEADER, encodeURIComponent(user.name));
    headers.set(ROLE_HEADER, user.role);
  }
  return NextResponse.next({ request: { headers } });
}
