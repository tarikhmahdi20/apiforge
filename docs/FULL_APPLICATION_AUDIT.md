# Application audit

Audit date: 31 December 2026. Scope: the code at commit `34a908e`, and the working tree after the changes described here.

## Summary

The original application had a wide feature set, but several features reported success without doing the work, and one flaw let any website run code on the user's computer. The critical and high findings below are fixed and covered by tests. Permissions per workspace, single sign-on and several protocols are still missing.

## Checks

| Check | Before | After |
|---|---|---|
| Type check and production build | Passed | Passed |
| Lint | Not configured | 0 errors, 5 warnings |
| Unit tests | None | 188 passed |
| Integration tests (real server and PostgreSQL) | None | 59 passed |
| Browser tests (Edge) | None | 13 passed |
| `npm audit` | 14 vulnerabilities, 2 critical | 0 |
| Database migrations | None (`db push` only) | 6, no drift from the schema |

The AI assistant was tested against a stub server only. No request was sent to a real AI provider. The Docker files were written without Docker at hand and have not been built.

## Findings

### Critical and high

| # | Finding | Status |
|---|---|---|
| 1 | Pre-request scripts ran in Node's `vm`, which is not a security boundary, and the API accepted cross-site requests. A web page could run code on the machine. Reproduced before the fix. | Fixed: scripts run in QuickJS WebAssembly; cross-site requests get 403 |
| 2 | The server listened on every network interface without authentication. | Fixed: loopback only by default; other hosts need a list and an access token |
| 3 | The outbound address check could be bypassed by DNS and redirects. | Fixed: checked at connect time and on every redirect |
| 4 | Credentials were stored in plain text in the database, history, audit log and browser storage. | Fixed: encrypted or masked; see [SECURITY_AUDIT.md](SECURITY_AUDIT.md) |
| 5 | A script that crashed or hung was only logged, so broken tests passed. | Fixed: reported as a failed test |
| 6 | Unknown assertion types counted as passed. | Fixed: they fail |
| 7 | The comparator's static mode invented 200 and 400 status codes. | Fixed |
| 8 | "Block DELETE" did nothing, and the production check existed only in the browser. | Fixed: the server enforces confirmation and skips blocked steps |
| 9 | Running a test suite by its ID did nothing. | Fixed |

### Medium

| # | Finding | Status |
|---|---|---|
| 10 | Choosing "No Environment" was undone on reload, which could activate Production. | Fixed |
| 11 | JSON bodies were re-serialised, which changed large integers. The raw response text was lost. | Fixed |
| 12 | Header changes made by pre-request scripts were ignored. | Fixed |
| 13 | Environment updates and data clearing were not atomic. | Fixed |
| 14 | Load errors in History and Reports looked like empty lists, and raw database errors reached clients. | Fixed |
| 15 | `curl -F`, Postman form-data and OpenAPI `$ref` parameters were imported incorrectly. | Fixed |
| 16 | The sidebar always said "PostgreSQL Connected". | Fixed: live check |
| 17 | The light theme was unreadable in places, and seven pages were wider than a phone screen. | Fixed |

### Second review

A later review of the first round of fixes found these. Each has a test.

| # | Finding | Status |
|---|---|---|
| 22 | The comparator called changed values a match in `EXACT` mode, and stored secrets unmasked. | Fixed |
| 23 | The comparator and the cURL matcher sent state-changing requests to production without asking. | Fixed: same confirmation as everywhere else |
| 24 | A suite silently skipped requests that had been deleted. | Fixed: the run fails and names them |
| 25 | A folder run left out nested folders. | Fixed |
| 26 | A run with a deleted environment went ahead without variables. | Fixed: refused with 404 |
| 27 | A redirect to another site carried API-key headers along. | Fixed |
| 28 | JSONPath checks could pass although the value was missing. | Fixed |
| 29 | A mocked page ran on the origin of the app and could call its API. | Fixed: sandboxed, and request values are escaped |
| 30 | Mocks with status 204 or 304 crashed. | Fixed |
| 31 | Editing a request as cURL erased auth that cURL cannot show, such as OAuth or JWT. | Fixed |

### Open

| # | Finding |
|---|---|
| 18 | Roles apply to all workspaces, and users are managed on the command line. The `Report` table exists but nothing uses it. Audit entries made before users existed carry a made-up name. |
| 19 | Mock endpoints are matched by path and method across all workspaces. |
| 20 | Several pages are single files of 600 to 1,600 lines (Collections, Environments, Comparator). |
| 21 | Digest authentication and scripts are not available in load tests. |

## Feature status

| Area | Status |
|---|---|
| REST and GraphQL requests, custom methods, seven body types | Working |
| GraphQL schema browser | Built; not tested against a live GraphQL server |
| WebSocket, server-sent events | Working |
| Collections, folders, environments, search | Working |
| Collection runner, data files, contract checks | Working |
| Parity comparator, cURL matcher | Working |
| Shared auth and scripts, cookies, retries, extraction | Working |
| Test generation from OpenAPI, coverage | Working; `pattern` rules need an example value |
| Permission tests, run comparison, flaky requests | Working |
| Schedules, webhook alerts | Working while the server runs; tested against a stand-in webhook, not Slack or Teams |
| Users and roles, backup and restore | Working |
| MCP server | Working at protocol level; not tried with a real assistant |
| Docker | Not tested |
| Load, stress, spike and soak tests | Working, from one machine |
| OpenAPI breaking-change check | Working |
| Command line and CI workflow | Command line working; the workflow has not run on GitHub yet |
| AI assistant | Built; needs an API key |
| SOAP | Possible as an XML request; no WSDL support |
| gRPC, Socket.IO, WebRTC, HTTP/2, HTTP/3 | Not available |
