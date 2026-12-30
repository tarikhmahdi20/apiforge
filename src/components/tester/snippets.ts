import { buildCurlFromRequest } from '@/lib/curl-parser';
import type { RequestTab } from './model';

export const SNIPPET_LANGS = [['curl', 'cURL'], ['fetch', 'JavaScript (fetch)'], ['python', 'Python (requests)'], ['go', 'Go'], ['java', 'Java'], ['csharp', 'C#'], ['php', 'PHP']] as const;
export type SnippetLang = (typeof SNIPPET_LANGS)[number][0];

const q = (s: string) => JSON.stringify(s);

export function makeSnippet(tab: RequestTab, lang: SnippetLang): { code: string; note?: string } {
  const note = ['oauth1', 'oauth2', 'awsv4', 'digest', 'jwt'].includes(tab.auth.type) ? `${tab.auth.type} credentials are computed when APIForge sends the request, so they are not in this snippet.` : undefined;
  if (lang === 'curl') return { code: buildCurlFromRequest(tab), note };

  const headers: Record<string, string> = {};
  tab.headers.filter((h) => h.enabled && h.key).forEach((h) => (headers[h.key] = h.value));
  const params = tab.queryParams.filter((p) => p.enabled && p.key);
  const { auth } = tab;
  if (auth.type === 'bearer' && auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (auth.type === 'basic') headers.Authorization = `Basic ${btoa(unescape(encodeURIComponent(`${auth.username || ''}:${auth.password || ''}`)))}`;
  if (auth.type === 'apiKey' && auth.key) {
    if (auth.in === 'query') params.push({ key: auth.key, value: auth.value || '', enabled: true });
    else headers[auth.key] = auth.value || '';
  }
  const url = tab.url + (params.length ? (tab.url.includes('?') ? '&' : '?') + params.map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`).join('&') : '');

  let body: string | null = null;
  if (!['GET', 'HEAD'].includes(tab.method) && !['none', 'form-data', 'binary'].includes(tab.bodyType) && tab.body) {
    body = tab.body;
    const type = { json: 'application/json', graphql: 'application/json', xml: 'application/xml', 'x-www-form-urlencoded': 'application/x-www-form-urlencoded' }[tab.bodyType];
    if (tab.bodyType === 'x-www-form-urlencoded') {
      try {
        const list = JSON.parse(body);
        if (Array.isArray(list)) body = new URLSearchParams(list.filter((r) => r.enabled !== false && r.key).map((r) => [r.key, r.value ?? ''])).toString();
      } catch {}
    }
    if (type && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = type;
  }
  const bodyNote = ['form-data', 'binary'].includes(tab.bodyType) ? 'File bodies are only included in the cURL snippet.' : undefined;
  const entries = Object.entries(headers);
  const code = {
    fetch: () => `const response = await fetch(${q(url)}, {
  method: ${q(tab.method)},
  headers: ${JSON.stringify(headers, null, 2).replace(/\n/g, '\n  ')},${body !== null ? `\n  body: ${q(body)},` : ''}
});
console.log(response.status, await response.text());`,
    python: () => `import requests

response = requests.request(
    ${q(tab.method)},
    ${q(url)},
    headers=${JSON.stringify(headers, null, 4).replace(/\n/g, '\n    ')},${body !== null ? `\n    data=${q(body)}.encode("utf-8"),` : ''}
)
print(response.status_code, response.text)`,
    go: () => `package main

import (
\t"fmt"
\t"io"
\t"net/http"${body !== null ? '\n\t"strings"' : ''}
)

func main() {
\treq, err := http.NewRequest(${q(tab.method)}, ${q(url)}, ${body !== null ? `strings.NewReader(${q(body)})` : 'nil'})
\tif err != nil {
\t\tpanic(err)
\t}
${entries.map(([k, v]) => `\treq.Header.Set(${q(k)}, ${q(v)})\n`).join('')}\tres, err := http.DefaultClient.Do(req)
\tif err != nil {
\t\tpanic(err)
\t}
\tdefer res.Body.Close()
\tbody, _ := io.ReadAll(res.Body)
\tfmt.Println(res.Status, string(body))
}`,
    java: () => `import java.net.URI;
import java.net.http.*;

var request = HttpRequest.newBuilder(URI.create(${q(url)}))
${entries.map(([k, v]) => `    .header(${q(k)}, ${q(v)})\n`).join('')}    .method(${q(tab.method)}, ${body !== null ? `HttpRequest.BodyPublishers.ofString(${q(body)})` : 'HttpRequest.BodyPublishers.noBody()'})
    .build();
var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
System.out.println(response.statusCode() + " " + response.body());`,
    csharp: () => `using var client = new HttpClient();
using var request = new HttpRequestMessage(new HttpMethod(${q(tab.method)}), ${q(url)});
${body !== null ? `request.Content = new StringContent(${q(body)});\nrequest.Content.Headers.Clear();\n` : ''}${entries.map(([k, v]) => `request.${/^content-/i.test(k) && body !== null ? 'Content.' : ''}Headers.TryAddWithoutValidation(${q(k)}, ${q(v)});\n`).join('')}using var response = await client.SendAsync(request);
Console.WriteLine($"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");`,
    php: () => {
      const p = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
      return `<?php
$ch = curl_init(${p(url)});
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => ${p(tab.method)},
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [${entries.map(([k, v]) => p(`${k}: ${v}`)).join(', ')}],${body !== null ? `\n    CURLOPT_POSTFIELDS => ${p(body)},` : ''}
]);
$body = curl_exec($ch);
echo curl_getinfo($ch, CURLINFO_HTTP_CODE), ' ', $body;`;
    },
  }[lang]();
  return { code, note: bodyNote || note };
}
