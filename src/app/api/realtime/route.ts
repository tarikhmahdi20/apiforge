import { errorResponse, sseResponse } from '@/lib/api-response';
import { headerMap, loadEnvironment } from '@/lib/http-dispatcher';
import { openRealtime } from '@/lib/realtime';
import { RunError } from '@/lib/run-service';
import { assertUrlAllowed } from '@/lib/security/network-policy';
import { replaceVariables } from '@/lib/variable-replacer';

/** Opens a connection and streams its events until either side closes it. */
export async function POST(req: Request) {
  try {
    const { protocol, url, headers, subprotocols, environmentId, allowSelfSignedSsl } = await req.json();
    if (!['websocket', 'sse'].includes(protocol)) throw new RunError('Protocol must be "websocket" or "sse"');
    const vars = (await loadEnvironment(environmentId))?.variables ?? {};
    const target = replaceVariables(String(url || ''), vars).trim();
    assertUrlAllowed(target, protocol === 'sse' ? ['http:', 'https:'] : ['ws:', 'wss:']);
    const abort = new AbortController();
    req.signal.addEventListener('abort', () => abort.abort());
    return sseResponse(
      (emit) => openRealtime({
        protocol,
        url: target,
        headers: Object.fromEntries(Object.entries(headerMap(headers)).map(([k, v]) => [k, replaceVariables(v, vars)])),
        subprotocols: Array.isArray(subprotocols) ? subprotocols.map(String).filter(Boolean) : [],
        rejectUnauthorized: allowSelfSignedSsl !== true,
      }, emit, abort.signal),
      () => abort.abort()
    );
  } catch (error) {
    return errorResponse(error);
  }
}
