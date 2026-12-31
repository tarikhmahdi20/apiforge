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
- Runs: shared auth and scripts, cookies, retries, extraction, request order, comparison of runs, flaky requests
- OpenAPI test generation and coverage
- Permission tests
- Schedules with webhook alerts and clean-up of old runs
- Users with roles, real names in the audit log, backup and restore
- MCP server for AI assistants
- Docker files (not tested yet)

## Next

| Item | Why | Size | Depends on |
|---|---|---|---|
| Permissions per workspace | Roles apply to the whole server today | M | None |
| Single sign-on and user management in the UI | Users are managed on the command line today | M | Choice of sign-in provider |
| Email alerts | Only webhooks today | S | A mail server |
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

## Not planned for now

- **Visual flow builder**: collections, scripts and extraction cover the same need.
- **WebRTC**: peer connections cannot be tested usefully from a server.
- **HTTP/3**: Node.js has no stable client. Review when it does.
