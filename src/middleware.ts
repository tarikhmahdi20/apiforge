import { NextRequest, NextResponse } from 'next/server';
import { evaluateRequest } from '@/lib/security/request-guard';

export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

export function middleware(req: NextRequest) {
  const result = evaluateRequest(
    {
      method: req.method,
      pathname: req.nextUrl.pathname,
      host: req.headers.get('host'),
      origin: req.headers.get('origin'),
      secFetchSite: req.headers.get('sec-fetch-site'),
      authorization: req.headers.get('authorization'),
    },
    {
      allowedHosts: (process.env.APIFORGE_ALLOWED_HOSTS || '')
        .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
      accessToken: process.env.APIFORGE_ACCESS_TOKEN || '',
    }
  );
  if (result.ok) return NextResponse.next();
  return NextResponse.json(
    { error: result.error },
    { status: result.status, headers: result.challenge ? { 'WWW-Authenticate': 'Basic realm="APIForge"' } : {} }
  );
}
