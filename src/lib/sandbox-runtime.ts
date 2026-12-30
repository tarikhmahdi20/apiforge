/**
 * JavaScript that runs INSIDE the QuickJS sandbox before the user's script.
 * It implements the Postman-compatible `pm` API. Data crosses the boundary only as JSON strings:
 * `__input` in, `__result()` out, and `__drain()` / `__settle()` for pm.sendRequest.
 */
export const SANDBOX_RUNTIME = String.raw`
(function (global) {
  const input = JSON.parse(global.__input);
  delete global.__input;
  const vars = input.variables, captured = {}, tests = [], logs = [], queue = [], waiting = {};
  let sendCount = 0;

  const show = (v) => {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.name + ': ' + v.message;
    try { const s = JSON.stringify(v); return s === undefined ? String(v) : s; } catch (e) { return String(v); }
  };
  const logger = (prefix) => (...args) => { if (logs.length < 1000) logs.push(prefix + args.map(show).join(' ')); };
  global.console = { log: logger(''), info: logger('[INFO] '), warn: logger('[WARN] '), error: logger('[ERROR] '), debug: logger('') };

  const deepEqual = (a, b) => {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  };
  const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : v instanceof RegExp ? 'regexp' : typeof v);
  const isEmpty = (v) => v === null || v === undefined || (typeof v === 'object' ? Object.keys(v).length === 0 : String(v).length === 0);

  // ---- expect(): the chai subset used by Postman scripts ----
  function expect(actual, label) {
    let negate = false, deep = false;
    const prefix = label ? label + ': ' : '';
    const check = (ok, msg) => {
      if (ok === negate) throw new Error(prefix + 'Expected ' + show(actual) + (negate ? ' not ' : ' ') + msg);
      return chain;
    };
    const eq = (a, b) => (deep ? deepEqual(a, b) : a === b);
    const size = () => (actual === null || actual === undefined ? undefined : actual.length);
    const chain = function () { return chain; };
    const def = (names, get) => names.forEach((n) => Object.defineProperty(chain, n, { get, configurable: true }));
    const fn = (names, f) => def(names, () => f);
    def(['to', 'be', 'been', 'is', 'that', 'which', 'and', 'has', 'have', 'with', 'at', 'of', 'same', 'but', 'does'], () => chain);
    def(['not'], () => { negate = !negate; return chain; });
    def(['deep'], () => { deep = true; return chain; });
    // Property assertions; they are also callable (.be.true and .be.true()).
    def(['null'], () => check(actual === null, 'to be null'));
    def(['undefined'], () => check(actual === undefined, 'to be undefined'));
    def(['true'], () => check(actual === true, 'to be true'));
    def(['false'], () => check(actual === false, 'to be false'));
    def(['ok'], () => check(!!actual, 'to be truthy'));
    def(['exist'], () => check(actual !== null && actual !== undefined, 'to exist'));
    def(['empty'], () => check(isEmpty(actual), 'to be empty'));
    def(['NaN'], () => check(Number.isNaN(actual), 'to be NaN'));
    fn(['equal', 'equals', 'eq'], (e) => check(eq(actual, e), 'to equal ' + show(e)));
    fn(['eql', 'eqls'], (e) => check(deepEqual(actual, e), 'to deeply equal ' + show(e)));
    fn(['above', 'gt', 'greaterThan'], (n) => check(actual > n, 'to be above ' + n));
    fn(['least', 'gte'], (n) => check(actual >= n, 'to be at least ' + n));
    fn(['below', 'lt', 'lessThan'], (n) => check(actual < n, 'to be below ' + n));
    fn(['most', 'lte'], (n) => check(actual <= n, 'to be at most ' + n));
    fn(['within'], (a, b) => check(actual >= a && actual <= b, 'to be within ' + a + '..' + b));
    fn(['closeTo', 'approximately'], (n, d) => check(Math.abs(actual - n) <= d, 'to be close to ' + n + ' +/- ' + d));
    fn(['match', 'matches'], (re) => check(re.test(String(actual)), 'to match ' + re));
    fn(['string'], (s) => check(typeof actual === 'string' && actual.includes(s), 'to contain ' + show(s)));
    fn(['satisfy'], (f) => check(!!f(actual), 'to satisfy the predicate'));
    fn(['lengthOf', 'length'], (n) => check(size() === n, 'to have length ' + n + ', got ' + size()));
    fn(['members'], (list) => check(Array.isArray(actual) && actual.length === list.length &&
      list.every((x) => actual.some((y) => (deep ? deepEqual(x, y) : x === y))), 'to have members ' + show(list)));
    fn(['keys', 'key'], (...k) => { const keys = k.flat(); return check(actual && Object.keys(actual).length === keys.length &&
      keys.every((x) => x in actual), 'to have keys ' + show(keys)); });
    fn(['oneOf'], (list) => check(Array.isArray(list) && list.some((x) => eq(actual, x)), 'to be one of ' + show(list)));
    fn(['property'], (name, ...rest) => {
      const has = actual !== null && actual !== undefined && typeof actual === 'object' && name in actual;
      return rest.length === 0 || rest[0] === undefined
        ? check(has, 'to have property ' + show(name))
        : check(has && eq(actual[name], rest[0]), 'to have property ' + show(name) + ' equal to ' + show(rest[0]));
    });
    fn(['status'], (code) => check(input.response && input.response.statusCode === code, 'to have status ' + code));
    fn(['throw'], () => { let threw = false; try { actual(); } catch (e) { threw = true; } return check(threw, 'to throw'); });
    const typeCheck = (t) => check(typeOf(actual) === String(t).toLowerCase(), 'to be a ' + t + ', got ' + typeOf(actual));
    const include = (e) => check(
      typeof actual === 'string' ? actual.includes(e)
        : Array.isArray(actual) ? actual.some((x) => eq(x, e))
        : !!actual && typeof actual === 'object' && Object.keys(e).every((k) => eq(actual[k], e[k])),
      'to include ' + show(e));
    const chainable = (names, f) => def(names, () => new Proxy(f, { get: (t, p) => chain[p] }));
    chainable(['a', 'an'], typeCheck);
    chainable(['include', 'includes', 'contain', 'contains'], include);
    return chain;
  }

  const store = (source) => ({
    get: (k) => vars[k],
    set: (k, v) => {
      const s = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v === undefined || v === null ? '' : v);
      vars[k] = s; captured[k] = { value: s, source };
    },
    unset: (k) => { delete vars[k]; delete captured[k]; },
    has: (k) => Object.prototype.hasOwnProperty.call(vars, k),
    toObject: () => Object.assign({}, vars),
    replaceIn: (s) => String(s).replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (m, k) => (k in vars ? vars[k] : m)),
  });

  const headerList = (headers) => {
    const find = (n) => Object.keys(headers).find((k) => k.toLowerCase() === String(n).toLowerCase());
    const set = (h, v) => {
      const key = typeof h === 'object' ? h.key : h, value = typeof h === 'object' ? h.value : v;
      const old = find(key); if (old) delete headers[old];
      headers[key] = String(value === undefined ? '' : value);
    };
    const methods = {
      get: (n) => { const k = find(n); return k === undefined ? undefined : headers[k]; },
      has: (n) => find(n) !== undefined,
      add: set, upsert: set,
      remove: (n) => { const k = find(n); if (k) delete headers[k]; },
      toObject: () => Object.assign({}, headers),
      each: (f) => Object.keys(headers).forEach((k) => f({ key: k, value: headers[k] })),
    };
    Object.keys(methods).forEach((m) => { if (!(m in headers)) Object.defineProperty(headers, m, { value: methods[m], enumerable: false }); });
    return headers;
  };

  const res = input.response;
  const parseBody = () => JSON.parse(res.text);
  const fail = (m) => { throw new Error(m); };
  const responseAssertions = () => {
    const status = () => (res ? res.statusCode : 0);
    const flag = (ok, msg) => { if (!ok) fail(msg + ' but got ' + status()); return () => {}; };
    const be = {};
    const range = { ok: [200, 300, 'a 2xx status'], success: [200, 300, 'a 2xx status'], redirection: [300, 400, 'a 3xx status'],
      clientError: [400, 500, 'a 4xx status'], serverError: [500, 600, 'a 5xx status'], error: [400, 600, 'an error status'] };
    Object.keys(range).forEach((k) => Object.defineProperty(be, k, { get: () => flag(status() >= range[k][0] && status() < range[k][1], 'Expected ' + range[k][2]) }));
    const exact = { accepted: 202, badRequest: 400, unauthorized: 401, forbidden: 403, notFound: 404, rateLimited: 429 };
    Object.keys(exact).forEach((k) => Object.defineProperty(be, k, { get: () => flag(status() === exact[k], 'Expected HTTP ' + exact[k]) }));
    Object.defineProperty(be, 'json', { get: () => { try { parseBody(); } catch (e) { fail('Expected a JSON response body'); } return () => {}; } });
    return { be, have: {
      status: (c) => { if (typeof c === 'string' ? res.statusText !== c : status() !== c) fail('Expected HTTP status ' + c + ' but got ' + status()); },
      header: (n, v) => { const got = headerList(res.headers).get(n);
        if (got === undefined) fail('Expected response to have header ' + n);
        if (v !== undefined && got !== v) fail('Expected header ' + n + ' to equal ' + v + ' but got ' + got); },
      body: (b) => { if (b !== undefined && res.text !== b) fail('Response body does not match'); },
      jsonBody: (path, value) => {
        let node; try { node = parseBody(); } catch (e) { fail('Expected valid JSON response body'); }
        if (path === undefined) return;
        for (const part of String(path).replace(/\[(\d+)\]/g, '.$1').split('.')) {
          if (node === null || typeof node !== 'object' || !(part in node)) fail("Expected JSON body to contain '" + path + "'");
          node = node[part];
        }
        if (value !== undefined && !deepEqual(node, value)) fail("Expected '" + path + "' to equal " + show(value) + ' but got ' + show(node));
      },
      jsonSchema: (schema) => { const err = global.__validateSchema(JSON.stringify(schema), res.text); if (err) fail('JSON schema mismatch: ' + err); },
    } };
  };

  const settle = (f, args) => { try { f.apply(null, args); } catch (e) { logs.push('[ERROR] pm.sendRequest callback error: ' + show(e)); } };
  const pm = {
    environment: store('pm.environment.set'), globals: store('pm.globals.set'),
    collectionVariables: store('pm.collectionVariables.set'), variables: store('pm.variables.set'),
    iterationData: { get: (k) => vars[k], has: (k) => k in vars, toObject: () => Object.assign({}, vars) },
    info: { eventName: input.isTestScript ? 'test' : 'prerequest', requestName: input.requestName || '' },
    request: { url: input.request.url, method: input.request.method, headers: headerList(input.request.headers), body: input.request.body },
    response: {
      code: res ? res.statusCode : 0, status: res ? res.statusText : '', responseTime: res ? res.responseTime : 0,
      responseSize: res ? res.text.length : 0, headers: headerList(res ? res.headers : {}),
      text: () => (res ? res.text : ''),
      json: () => { if (!res) return {}; try { return parseBody(); } catch (e) { throw new Error('Response body is not valid JSON: ' + e.message); } },
      get to() { return responseAssertions(); },
    },
    test: (name, f) => {
      const entry = { name: String(name), passed: true };
      tests.push(entry);
      const bad = (e) => { entry.passed = false; entry.error = (e && e.message) || String(e); };
      try { const r = f(); if (r && typeof r.then === 'function') r.then(undefined, bad); } catch (e) { bad(e); }
    },
    expect,
    sendRequest: (req, cb) => {
      if (sendCount >= 10) throw new Error('pm.sendRequest is limited to 10 calls per script');
      const id = ++sendCount;
      queue.push({ id, req: typeof req === 'string' ? { url: req } : req });
      return new Promise((resolve, reject) => { waiting[id] = { cb, resolve, reject }; });
    },
  };
  pm.test.skip = () => {};
  global.pm = pm;
  global.tests = {};
  global.responseBody = res ? res.text : '';
  global.responseCode = { code: res ? res.statusCode : 0 };
  global.statuscode = res ? res.statusCode : 0;
  try { global.responseItem = res ? parseBody() : null; } catch (e) { global.responseItem = null; }

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  global.btoa = (s) => { s = String(s); let o = ''; for (let i = 0; i < s.length; i += 3) {
    const a = s.charCodeAt(i), b = s.charCodeAt(i + 1), c = s.charCodeAt(i + 2);
    if (a > 255 || b > 255 || c > 255) throw new Error('btoa: character out of range');
    o += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (isNaN(b) ? '=' : B64[((b & 15) << 2) | (c >> 6)]) + (isNaN(c) ? '=' : B64[c & 63]); } return o; };
  global.atob = (s) => { s = String(s).replace(/[\s=]/g, '').replace(/-/g, '+').replace(/_/g, '/'); let o = '', buf = 0, bits = 0;
    for (const ch of s) { const v = B64.indexOf(ch); if (v < 0) throw new Error('atob: invalid character');
      buf = (buf << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; o += String.fromCharCode((buf >> bits) & 255); buf &= (1 << bits) - 1; } } return o; };

  global.__drain = () => JSON.stringify(queue.splice(0));
  global.__settle = (id, errorJson, responseJson) => {
    const w = waiting[id]; delete waiting[id];
    const err = errorJson ? new Error(JSON.parse(errorJson)) : null;
    let r = null;
    if (!err) { const raw = JSON.parse(responseJson);
      r = { code: raw.code, status: raw.status, responseTime: raw.responseTime, headers: headerList(raw.headers), text: () => raw.text, json: () => JSON.parse(raw.text) }; }
    if (w.cb) { settle(w.cb, [err, r]); w.resolve(r); } else if (err) w.reject(err); else w.resolve(r);
  };
  global.__fail = (message) => tests.push({ name: 'Script execution', passed: false, error: message });
  global.__result = () => {
    Object.keys(global.tests || {}).forEach((k) => tests.push(global.tests[k] ? { name: k, passed: true } : { name: k, passed: false, error: 'Expected truthy test condition' }));
    return JSON.stringify({ updatedVariables: vars, capturedVariables: captured, testResults: tests, logs,
      request: { url: String(pm.request.url), method: String(pm.request.method), headers: Object.assign({}, pm.request.headers), body: pm.request.body } });
  };
})(globalThis);
`;
