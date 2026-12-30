# Security audit

Audit date: 31 December 2026. This was an internal code review with automated tests, not an independent penetration test.

## Threats considered

1. A website open in the user's browser that tries to use the local APIForge server.
2. An imported collection with malicious scripts.
3. A request or redirect that tries to reach internal services or cloud metadata.
4. Someone who can read the database, a backup, logs or browser storage.
5. Someone on the same network.

## Controls

| Threat | Control |
|---|---|
| Cross-site requests | Requests with a foreign or opaque origin get 403 |
| DNS rebinding | Unknown `Host` headers get 421 |
| Malicious scripts | QuickJS in WebAssembly with time and memory limits, and no file, network or process access |
| Metadata services | Link-local and metadata addresses are always blocked, in every mode |
| Internal networks | Allowed for a local install; blocked in `public` mode unless listed |
| Redirects | Every redirect target is checked again |
| Stored credentials | AES-256-GCM; see [DATABASE_ARCHITECTURE.md](DATABASE_ARCHITECTURE.md) |
| History, audit log, AI prompts | Known secrets and credential-like fields are masked first |
| Browser storage | Literal credentials are removed from saved tabs |
| Previewed HTML | Shown in a sandboxed frame with scripts blocked |
| Network exposure | Listens on `127.0.0.1`; other hosts need `APIFORGE_ALLOWED_HOSTS` and `APIFORGE_ACCESS_TOKEN` |
| Framing and content sniffing | Security headers on every response |

## Verified

These were checked against the built application:

- The original exploit now fails: the cross-site call gets 403, and `process` is not defined in scripts.
- An unknown host name gets 421.
- Metadata addresses are blocked directly and through a redirect.
- Raw database rows do not contain the test credentials.
- `npm audit` reports 0 known vulnerabilities.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `APIFORGE_NETWORK_POLICY` | `local`, or `public` once other hosts are allowed | `local` may call private networks |
| `APIFORGE_ALLOWED_TARGETS` | Empty | Private hosts allowed in `public` mode |
| `APIFORGE_ALLOWED_HOSTS` | Empty | Host names that may serve the app |
| `APIFORGE_ACCESS_TOKEN` | Empty | Required once other hosts are allowed |
| `APIFORGE_ENCRYPTION_KEY` | Generated in `.apiforge/master.key` | Encryption key |

## Remaining risks

| Risk | Severity | Recommendation |
|---|---|---|
| One shared access token; no accounts or roles | High on a shared server | Keep APIForge local, or put it behind your own sign-in proxy with HTTPS |
| In `local` mode, a user can call any private address | Medium | Use `public` mode on shared servers |
| Credentials typed into a URL, body or script are stored as typed | Medium | Use environment variables |
| The generated key is on the same machine as the application | Medium | Set `APIFORGE_ENCRYPTION_KEY` from a secret manager |
| Mock endpoints need no access token and are shared by all workspaces | Medium | Do not put real data in mocks |
| Masking works by name and known value, so personal data in responses is not masked | Medium | Do not send sensitive responses to the AI assistant |
| No rate limiting | Low while local | Add it at the proxy |
