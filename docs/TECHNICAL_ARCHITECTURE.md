# Technical architecture

## Stack

Next.js 15 (App Router), React 19, TypeScript, Zustand, Tailwind CSS 3, Prisma 6, PostgreSQL. The existing stack was kept.

## Overview

```mermaid
flowchart LR
  UI[Browser UI] --> Guard[Middleware: request guard]
  CLI[apiforge CLI] --> Guard
  Guard --> Routes[API routes]
  Routes --> Services[Run, load, AI and realtime services]
  Services --> Engine[HTTP dispatcher]
  Engine --> Sandbox[QuickJS sandbox]
  Engine --> Policy[Network policy]
  Policy --> Target[API under test]
  Services --> Prisma[Prisma with encryption]
  Prisma --> DB[(PostgreSQL)]
```

The browser never calls the API under test. Every request goes through the server, so one policy covers them all.

## Modules

| Path | Responsibility |
|---|---|
| `src/middleware.ts`, `src/lib/security/request-guard.ts` | Host, origin, access-token and role checks |
| `src/lib/security/roles.ts` | What each role may do |
| `src/lib/security/network-policy.ts` | Which addresses may be called; checks DNS results at connect time |
| `src/lib/security/secrets.ts`, `src/lib/prisma.ts` | Encryption on write, decryption on read |
| `src/lib/security/redaction.ts` | Masks secrets before storage and AI use |
| `src/lib/http/` | Transport, authentication and request bodies |
| `src/lib/http-dispatcher.ts` | One request: variables, scripts, sending, assertions |
| `src/lib/script-sandbox.ts`, `sandbox-runtime.ts` | Runs `pm.*` scripts in WebAssembly with time and memory limits |
| `src/lib/run-service.ts` | Collection and suite runs, shared by both runner routes and the CLI |
| `src/lib/inheritance.ts`, `request-settings.ts` | Auth and scripts taken from folders and collections; retry and extraction rules |
| `src/lib/schedule-service.ts`, `src/instrumentation.ts` | Schedules, started with the server |
| `src/lib/permission-service.ts` | Runs requests as several users |
| `src/lib/testing/` | JSON Schema, OpenAPI comparison, coverage and test generation, run comparison, load engine |
| `src/lib/ai/` | Provider interface and the actions built on it |
| `src/lib/importers.ts`, `collection-importer.ts` | Import formats |
| `src/components/tester/` | Request builder and response views |
| `bin/apiforge.mjs` | Command line client and MCP server |

## Decisions

| Decision | Reason |
|---|---|
| QuickJS WebAssembly instead of Node `vm` | `vm` is not a security boundary |
| Node `http` instead of `fetch` | Exact bodies, timings, and control over DNS and redirects |
| Server-sent events for runs, load tests and WebSocket relay | Works in a normal Next.js server with no second process |
| Encryption in a Prisma extension | No route can forget it |
| Schedules inside the server, claimed by a conditional database update | No second process to install, and two servers never run the same time twice |
| Personal tokens over HTTP Basic or Bearer | Browser, CLI and MCP use the same check, with no passwords or sessions to protect |
| 412 response for production and load-test confirmation | The UI, CLI and other clients all meet the same rule |
| Histogram for latency | Memory stays constant however long a test runs |

## Limits

| Limit | Value |
|---|---|
| Load test | 200 users, 600 seconds, 1,000 requests per second, one test at a time |
| Request timeout | 600 seconds |

Load tests and open WebSocket sessions are held in memory, so run one server process.

## Errors

Routes return `{ "error": "...", "code": "..." }` through `src/lib/api-response.ts`. Database details go only to the server log.

## Tests

| Command | Covers |
|---|---|
| `npm test` | Engine, sandbox, policy, importers, contracts, AI provider |
| `npm run test:integration` | The built server with PostgreSQL and a stand-in API |
| `npm run test:e2e` | The main flows in an installed Edge or Chrome, and every page at phone width |

Integration and browser tests need a current build and `TEST_DATABASE_URL`. They refuse a database whose name does not contain "test".
