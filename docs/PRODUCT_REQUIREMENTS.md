# Product requirements

## Purpose

APIForge is a self-hosted workspace for building, testing and comparing APIs. Data stays in the team's own PostgreSQL database.

## Users

| User | Main need |
|---|---|
| QA engineer | Prove that a new API version behaves like the old one, and report it |
| Backend developer | Send requests quickly, debug them, and keep them in collections |
| DevOps engineer | Run the same checks in CI and get a clear exit code |
| Team lead | See pass rates and trends without reading raw logs |

## Competitive research

Prices and limits change often. Check each vendor's page before using these for a purchase. Most Apidog and Bruno comparisons are published by the vendors themselves.

| Product | Strength | Gap APIForge can use |
|---|---|---|
| Postman | Broadest platform | Since March 2026 the free plan covers [one user](https://learning.postman.com/docs/billing/about-plans) |
| Insomnia | REST, GraphQL, gRPC and WebSocket in a [clean client](https://dev.to/_d7eb1c1703182e3ce1782/postman-vs-insomnia-vs-bruno-best-api-client-in-2026-1pf7) | No parity comparison across collections was found |
| Bruno | [Offline, plain-text collections in Git](https://www.usebruno.com/compare/bruno-vs-hoppscotch) | No shared web workspace |
| Hoppscotch | Open source, runs in the browser, [wide realtime support](https://dev.to/pickuma/hoppscotch-vs-bruno-the-open-source-api-client-showdown-4e3a) | Less focus on regression reports |
| HTTPie | Simple command line and [desktop app](https://httpie.io/desktop) | Not a test-management tool |
| Swagger tools | The standard for OpenAPI design and documentation | Not a regression runner |
| SoapUI, ReadyAPI | Deep SOAP support; ReadyAPI sells [functional, performance and virtualisation as separate modules](https://apidog.com/blog/best-readyapi-alternative/) | Heavy for REST-only teams |
| Apidog | [Design, mocks, functional and performance tests in one product](https://apidog.com/blog/apidog-vs-soapui) | The closest competitor in scope |
| Thunder Client | Lives inside VS Code | [Free-tier limits](https://apidog.com/blog/thunder-client-pro-paywall-alternatives/) are reported differently by different sources |
| RapidAPI for Mac (Paw) | Native Mac app | [Reported as discontinued](https://www.macg.co/logiciels/2026/09/nokia-annonce-labandon-immediat-de-rapidapi-pour-mac-ex-paw-311089) in September 2026 |

**Position.** APIForge should lead on comparing API versions: response parity, contract differences and evidence that can be handed over. It should be good enough at sending requests that a team does not need a second tool.

## Requirements

Status: **Done**, **Partly**, or **Planned**.

| ID | Requirement | Status |
|---|---|---|
| R1 | Send HTTP requests with any method, body type and common authentication scheme | Done |
| R2 | Inspect the body, headers, cookies, timing and difference from the previous response | Done |
| R3 | Organise requests in workspaces, collections and folders, with environments | Done |
| R4 | Run collections and suites with scripts, assertions, chained variables and data files | Done |
| R5 | Compare two API versions by response and by contract | Done |
| R6 | Run load tests with limits, target confirmation and stop conditions | Done |
| R7 | Import Postman, OpenAPI, Insomnia, HAR, `.http` and cURL, and list what was not imported | Done |
| R8 | Run tests from CI with JUnit output | Done |
| R9 | AI help that works with more than one provider and never sees known credentials | Done; not tested with a live provider |
| R10 | WebSocket and server-sent events | Done |
| R11 | gRPC, SOAP with WSDL, Socket.IO | Planned |
| R12 | Accounts, roles and per-user activity | Partly: roles for the whole server, not per workspace; no single sign-on |
| R13 | Scheduled runs and alerts | Done for webhooks; no email |
| R14 | Webhook inspector | Planned |

## Quality requirements

- Secrets are encrypted in the database and never written to logs, history or browser storage.
- State-changing requests to a production environment need confirmation, enforced by the server.
- A test never reports success when it did not run.
- Every page works at 390 px width and in both themes.
