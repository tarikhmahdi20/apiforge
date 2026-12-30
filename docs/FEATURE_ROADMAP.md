# Feature roadmap

The order follows risk first, then value to a QA team. Sizes are relative: S, M, L.

## Delivered

- Security: sandboxed scripts, request guard, outbound address policy, encryption, masking
- Request engine: exact bodies, timings, cookies, eight authentication types, multipart and binary bodies
- Tester: response views, JSONPath filter, history, code snippets, GraphQL schema browser, per-request settings
- Testing: runner, suites, data files, JSON Schema, contract checks, load tests
- Contracts: stored OpenAPI versions and breaking-change detection
- Realtime: WebSocket and server-sent events
- AI assistant for Anthropic and OpenAI-compatible providers
- Command line, CI workflow, migrations, automated tests

## Next

| Item | Why | Size | Depends on |
|---|---|---|---|
| Accounts, roles and real audit users | Needed before a team shares one server | L | Choice of sign-in method |
| Scheduled runs with email or webhook alerts | Turns tests into monitoring | M | A background worker |
| Workspace-scoped mock URLs | Prevents clashes between workspaces | S | None |
| Webhook inspector | Common need, reuses the mock server | S | None |

## Later

| Item | Why | Size |
|---|---|---|
| gRPC client | Expected by backend teams | L |
| SOAP with WSDL import | Needed by enterprise and banking teams | L |
| HTTP/2 | Some services require it | M |
| Socket.IO client | Extends the realtime page | S |
| Collections as files in Git | Bruno's main advantage | M |
| Pact contract tests | Consumer-driven contracts | M |
| Load tests from several machines | More load than one machine can create | L |

## Not planned

- **WebRTC**: peer connections cannot be tested usefully from a server.
- **HTTP/3**: Node.js has no stable client. Review when it does.
