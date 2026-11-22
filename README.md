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

- **Postman & OpenAPI Importer**:
  - Import Postman Collections (v2.1) with nested folders and scripts.
  - Import OpenAPI 3.0 / Swagger JSON specifications.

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

1. **Node.js**: `v18.18.0` or higher (Node.js 20+ LTS recommended).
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

> **Default PostgreSQL settings:**
> - If your PostgreSQL user is `postgres` and password is `postgres`, the default string `postgresql://postgres:postgres@localhost:5432/apiforge_db?schema=public` will work directly.
> - Adjust `<USERNAME>` and `<PASSWORD>` to match your local PostgreSQL configuration.

---

### 5. Setup the PostgreSQL Database

#### Option A: Quick Setup (Automated via script)
Run the bundled database creation helper:
```bash
node test-db.js
```
*This checks if the database `apiforge_db` exists and automatically creates it if it does not.*

#### Option B: Manual Setup via psql
If you prefer creating the database manually via CLI:
```bash
psql -U postgres -h localhost -c "CREATE DATABASE apiforge_db;"
```

---

### 6. Sync Prisma Schema & Generate Client

Generate the Prisma Client and push the schema directly to your PostgreSQL database:

```bash
# 1. Generate Prisma Client
npx prisma generate

# 2. Sync database schema
npx prisma db push
```

*(Optional) Seed sample workspace and demonstration data:*
```bash
npm run db:seed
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

## 📜 Available NPM Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Next.js development server on port 3000 |
| `npm run build` | Generates Prisma client and compiles the production build |
| `npm run start` | Starts the production Next.js server |
| `npm run lint` | Runs Next.js ESLint checks |
| `npm run db:generate` | Regenerates Prisma Client JavaScript bindings |
| `npm run db:push` | Pushes Prisma schema changes directly into the database |
| `npm run db:migrate` | Runs Prisma development migrations |
| `npm run db:seed` | Seeds database with initial data |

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
