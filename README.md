# APIForge — Enterprise API Testing & Difference Analysis Platform

[![Next.js](https://img.shields.io/badge/Next.js-15.5.x-black.svg?style=flat&logo=next.js)](https://nextjs.org/)
[![Prisma ORM](https://img.shields.io/badge/Prisma-6.x-blue.svg?style=flat&logo=prisma)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15%2B-336791.svg?style=flat&logo=postgresql)](https://www.postgresql.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**APIForge** is an advanced enterprise-grade platform for automated API testing, regression comparison, token-chaining collection execution, mock server management, and executive difference analysis reporting built with **Next.js 15 (App Router)**, **PostgreSQL**, and **Prisma ORM**.

---

## 🚀 Key Features

- **Automated Collection Runner & Dynamic Token Chaining**:
  - Run multi-step API collection requests sequentially.
  - Full Postman sandbox support (`pm.environment.set`, `pm.test`, `pm.expect`).
  - Automatic extraction of authentication tokens (`token`, `access_token`, `jwt`) and dynamic propagation to downstream requests (`Authorization: Bearer {{token}}`).
  - Real-time Active Token & Variable Vault panel.

- **Multi-Collection API Comparator**:
  - Compare baseline API responses against migrated or candidate services.
  - 5 Comparison Modes: `EXACT`, `STRUCTURAL`, `VALUE`, `SCHEMA`, and `FLEXIBLE`.
  - Configurable ignored dynamic fields (e.g., `timestamp`, `requestId`, `token`).
  - Deep JSON path diffing and header mismatch detection.

- **Executive QA Reports Hub**:
  - High-density enterprise test reports with status matrices, latencies, and side-by-side payload & response comparisons.
  - Multi-format export:
    - 🌐 **Interactive Standalone HTML**
    - 🖨️ **Printable PDF**
    - 📊 **Excel / CSV Sheet**
    - 🧪 **JUnit XML (CI/CD integration)**
    - 📄 **Raw JSON**

- **Importers**:
  - Postman, OpenAPI 3 and Swagger 2, Insomnia v4, HAR, `.http` files, cURL and APIForge JSON.
  - Lists anything that could not be imported.

- **Performance Tests**: load, stress, spike and soak profiles with limits, pass criteria and live charts.

- **API Contracts**: store OpenAPI versions, find breaking changes, and check real responses against them.

- **Realtime Client**: WebSocket and server-sent events.

- **AI Assistant (optional)**: explains responses, writes tests, reviews security. Works with Anthropic or any OpenAI-compatible service.

- **Test generation and coverage**: create valid and invalid requests from an OpenAPI document, and see which operations and responses your tests reach.

- **Permission Tests**: send the same requests as different users and find anything they should not reach.

- **Schedules and alerts**: run collections or suites automatically, with a webhook for Slack, Teams, Discord or your own service.

- **Run comparison**: new failures, fixes and slower steps between two runs, plus flaky requests.

- **Shared settings**: authentication and scripts on collections and folders, cookies kept through a run, retries and value extraction without scripts.

- **Command Line**: run collections and suites in CI, with JUnit output, or offer them to an AI assistant over MCP.

- **cURL Command Matcher**:
  - Instantly compare any two cURL commands for header, query parameter, payload, and URL differences.

- **Built-in Mock Server**:
  - Simulate downstream endpoints with configurable HTTP status codes, latency delays, and response bodies.

---

## 🛠️ Technology Stack

- **Framework**: Next.js 15 (App Router, React 19)
- **Database & ORM**: PostgreSQL with Prisma ORM 6
- **Styling**: Tailwind CSS + Custom Dark Theme
- **State Management**: Zustand
- **Utility Engines**: Custom JSON diff engine, safe script execution sandbox, dynamic variable replacer

---

## 💻 Complete Setup Guide (Step-by-Step for Any PC)

Follow these instructions to set up and run APIForge on another computer (Windows, macOS, or Linux).

### 1. Prerequisites

Before starting, make sure your computer has the following installed:

1. **Node.js**: 22 LTS or later.
   - Check version: `node -v`
2. **Git**:
   - Check version: `git -v`
3. **PostgreSQL**: PostgreSQL 14, 15, or 16 installed and running locally on port `5432`.
   - Windows: Download from [postgresql.org](https://www.postgresql.org/download/windows/) or via Chocolatey/Winget.
   - macOS: `brew install postgresql@15 && brew services start postgresql@15`
   - Linux (Ubuntu/Debian): `sudo apt update && sudo apt install postgresql postgresql-contrib && sudo systemctl start postgresql`

---

### 2. Clone the Repository

Clone the project from GitHub and navigate to the root directory:

```bash
git clone https://github.com/tarikhmahdi20/apiforge.git
cd apiforge
```

---

### 3. Install Dependencies

Install all required npm dependencies:

```bash
npm install
```

---

### 4. Configure Environment Variables

Create your local `.env` file from `.env.example`:

**On Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

**On macOS / Linux (Bash):**
```bash
cp .env.example .env
```

Open `.env` in your text editor and verify or update your PostgreSQL connection string:

```env
DATABASE_URL="postgresql://<USERNAME>:<PASSWORD>@localhost:5432/apiforge_db?schema=public"
```

---

### 5. Setup the PostgreSQL Database

Create the database named in `DATABASE_URL`, then apply the migrations:

```bash
npm run db:create
npm run db:deploy
```

*(Optional) Add sample data. It is skipped if the default workspace already has collections:*
```bash
npm run db:seed
```

---

### 6. Upgrading a database created with `prisma db push`

Skip this for a new installation. Back up the database first.

```bash
npx prisma migrate resolve --applied 0_init
npm run db:deploy
npm run db:encrypt-secrets
```

---

### 7. Run the Application

#### Start in Development Mode:
```bash
npm run dev
```

Once the development server boots, open your browser and navigate to:
👉 **[http://localhost:3000](http://localhost:3000)**

#### Build for Production:
```bash
npm run build
npm run start
```

---

## 🔐 Security and Configuration

APIForge listens on this computer only. Secrets are encrypted with a key in `.apiforge/master.key`. **Back up that file with the database**: without it, stored secrets cannot be read.

`.env.example` lists every setting. To let other machines connect, set `APIFORGE_ALLOWED_HOSTS` and either `APIFORGE_ACCESS_TOKEN` or `APIFORGE_USERS=on`, and serve the app over HTTPS.

### Users and roles

Set `APIFORGE_USERS=on`, restart, and give each person a token:

```bash
npm run users -- add "Rahim" tester
```

The browser asks for a user name and password: any name works, the password is the token. Then nobody gets in without a token, also not on this computer. `npm run users` lists the other commands.

| Role | May |
| :--- | :--- |
| `viewer` | Look at everything except stored credentials. May not send requests or change anything |
| `tester` | Everything except deleting workspaces or their whole history |
| `admin` | Everything |

Roles apply to all workspaces. There are no permissions per workspace.

### Backup and restore

```bash
npm run db:backup
npm run db:restore -- .apiforge/backups/FILE.dump --confirm apiforge_db
```

A restore first saves the current content, and changes nothing if it fails. Both need the PostgreSQL client tools.

### Docker

```bash
POSTGRES_PASSWORD=ChooseOne docker compose up -d --build
```

The app is then on http://localhost:3000, from this computer only. The Docker files have not been tested yet.

### AI assistant

Add to `.env` and restart:

```env
APIFORGE_AI_PROVIDER=anthropic
APIFORGE_AI_API_KEY=your-key
```

For an OpenAI-compatible service, use `openai` and also set `APIFORGE_AI_BASE_URL` and `APIFORGE_AI_MODEL`.

---

## ⌨️ Command Line and CI

Start APIForge, then:

```bash
node bin/apiforge.mjs list
node bin/apiforge.mjs run --collection "Users API" --env Staging --junit results.xml
```

The exit code is 0 when everything passed, 1 for failures and 2 when the run could not start. `--help` lists all options.

To let an AI assistant that supports the Model Context Protocol run tests and read results, register this command with it:

```bash
node /path/to/apiforge/bin/apiforge.mjs mcp
```

It cannot confirm runs that change a production environment, and it does not receive response bodies. `.github/workflows/ci.yml` tests APIForge itself.

---

## 📜 Available NPM Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the development server on port 3000 |
| `npm run build` | Generates the Prisma client and builds for production |
| `npm run start` | Starts the production server |
| `npm run check` | Type check, lint and unit tests |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests the built server; needs `TEST_DATABASE_URL` |
| `npm run test:e2e` | Browser tests; also needs Edge or Chrome |
| `npm run db:create` | Creates the database if it is missing |
| `npm run db:deploy` | Applies migrations |
| `npm run db:migrate` | Creates a migration during development |
| `npm run db:backup`, `npm run db:restore` | Save and restore the database |
| `npm run users` | Manages users and roles |
| `npm run db:encrypt-secrets` | Encrypts secrets stored by older versions |
| `npm run db:seed` | Adds sample data |

`TEST_DATABASE_URL` must point to a disposable database whose name contains "test". The tests delete data.

---

## 📚 Documentation

[Audit](docs/FULL_APPLICATION_AUDIT.md) · [Requirements](docs/PRODUCT_REQUIREMENTS.md) · [Roadmap](docs/FEATURE_ROADMAP.md) · [Architecture](docs/TECHNICAL_ARCHITECTURE.md) · [Database](docs/DATABASE_ARCHITECTURE.md) · [Security](docs/SECURITY_AUDIT.md) · [UX](docs/UX_UI_AUDIT.md)

---

## 🔍 Troubleshooting

### 1. `Error: connect ECONNREFUSED 127.0.0.1:5432`
- **Cause**: PostgreSQL service is not running on your machine.
- **Solution**:
  - Windows: Open `services.msc`, locate `postgresql-x64-<version>`, and click **Start**.
  - macOS: `brew services start postgresql`
  - Linux: `sudo systemctl start postgresql`

### 2. `Authentication failed for user "postgres"`
- **Cause**: The password or username in `.env` does not match your PostgreSQL setup.
- **Solution**: Update the `DATABASE_URL` in `.env` with your correct PostgreSQL username and password.

### 3. Prisma Client is not recognized or out of date
- **Solution**: Run `npx prisma generate` after installing dependencies or whenever `prisma/schema.prisma` is modified.

### 4. Port 3000 is already in use
- **Solution**: Next.js will automatically try port 3001, or you can specify a custom port:
  ```bash
  npm run dev -- -p 3005
  ```

---

## 📄 License
This project is licensed under the MIT License.
