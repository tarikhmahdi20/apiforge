# Database architecture

PostgreSQL 14 or later, managed by Prisma migrations in `prisma/migrations`. The automated checks ran on PostgreSQL 16.

## Model

```mermaid
erDiagram
  Workspace ||--o{ Collection : has
  Workspace ||--o{ Environment : has
  Workspace ||--o{ TestSuite : has
  Workspace ||--o{ TestRun : has
  Workspace ||--o{ ComparisonRun : has
  Workspace ||--o{ CurlComparison : has
  Workspace ||--o{ MockEndpoint : has
  Workspace ||--o{ RequestHistory : has
  Workspace ||--o{ ApiSpec : has
  Workspace ||--o{ AuditLog : has
  Collection ||--o{ CollectionFolder : has
  Collection ||--o{ ApiRequest : has
  Collection ||--o{ ComparisonRun : "is baseline of"
  CollectionFolder |o--o{ CollectionFolder : contains
  CollectionFolder |o--o{ ApiRequest : groups
  Environment ||--o{ EnvironmentVariable : has
  Environment |o--o{ TestSuite : "used by"
  TestSuite |o--o{ TestRun : produces
  TestRun ||--o{ TestResult : has
  ApiRequest |o--o{ TestResult : "tested by"
```

`User` and `Report` have no relations and are not used yet.

## Rules

- **Deletes.** Deleting a workspace deletes everything in it. Deleting a request, folder or suite keeps its past results and clears the reference.
- **JSONB** holds data that varies in shape: headers, bodies, assertions, summaries and OpenAPI documents. Fields used for filtering are normal columns.
- **Indexes** cover foreign keys and the lists sorted by date within a workspace.
- **Load tests** are `TestRun` rows of type `PERFORMANCE`, with their time series in `summary`.
- `(workspaceId, name, version)` is unique for API specifications.

## Encrypted fields

AES-256-GCM, with a fresh nonce for each value. Encrypted values start with `enc:v1:`.

| Table | Fields |
|---|---|
| `EnvironmentVariable` | `value` |
| `ApiRequest` | Credentials in `auth`; values in `headers` and `queryParams` whose name marks a credential |

Values that only refer to a variable, such as `{{token}}`, stay readable. A credential typed into a URL, body or script is **not** encrypted.

## Migrations

| Migration | Change |
|---|---|
| `0_init` | The original schema |
| `20261231000000_request_history_and_api_specs` | Request history and API specifications |
| `20261231010000_default_workspace` | Creates the default workspace |
| `20261231020000_request_settings` | Per-request timeout and redirect settings |

## Procedures

**New installation**

```bash
npm run db:create
npm run db:deploy
```

**Database created earlier with `prisma db push`**. Back it up first.

```bash
npx prisma migrate resolve --applied 0_init
npm run db:deploy
npm run db:encrypt-secrets
```

**Backup.** Save the database and `.apiforge/master.key` (or `APIFORGE_ENCRYPTION_KEY`) together. Without the key, stored secrets cannot be recovered.

```bash
pg_dump -Fc -U postgres -f apiforge_db.dump apiforge_db
```

There is no automatic cleanup of old runs. History can be cleared from the UI.
