import { NextResponse } from 'next/server';
import { dispatchHttpRequest } from '@/lib/http-dispatcher';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      url,
      method = 'GET',
      headers = [],
      queryParams = [],
      bodyType = 'none',
      body: reqBody = '',
      auth = {},
      preScript = '',
      postScript = '',
      assertions = [],
      environmentId = null,
      variables = {},
      allowSelfSignedSsl = true,
      timeoutMs = 30000,
    } = body;

    if (!url || !String(url).trim()) {
      return NextResponse.json({ error: 'Request URL is required' }, { status: 400 });
    }

    const res = await dispatchHttpRequest({
      url,
      method,
      headers,
      queryParams,
      bodyType,
      body: reqBody,
      auth,
      preScript,
      postScript,
      assertions,
      environmentId,
      variables,
      allowSelfSignedSsl,
      timeoutMs,
    });

    return NextResponse.json({
      finalUrl: res.finalUrl,
      generatedCurl: res.generatedCurl,
      statusCode: res.statusCode,
      statusText: res.statusText,
      responseTime: res.responseTime,
      responseSize: res.responseSize,
      headers: res.responseHeaders,
      requestHeaders: res.resolvedHeaders,
      body: res.responseBody,
      error: res.error,
      assertions: res.assertions,
      scriptTests: res.scriptTests,
      capturedVariables: res.capturedVariables,
      updatedVariables: res.updatedVariables,
      logs: res.logs,
      status: res.passed ? 'PASSED' : 'FAILED',
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
