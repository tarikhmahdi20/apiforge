# APIForge — Enterprise API Testing & Difference Analysis Platform

[![Next.js](https://img.shields.io/badge/Next.js-15.3.1-black.svg?style=flat&logo=next.js)](https://nextjs.org/)
[![Prisma ORM](https://img.shields.io/badge/Prisma-6.5.0-blue.svg?style=flat&logo=prisma)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15%2B-336791.svg?style=flat&logo=postgresql)](https://www.postgresql.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**APIForge** is a complete, modern web-based API testing, automated comparison, token-chaining collection runner, and executive reporting engine built with **Next.js (App Router)**, **PostgreSQL**, and **Prisma ORM**.

---

## 🚀 Key Features

- **Automated Collection Runner & Token Chaining**:
  - Execute multi-step API collections sequentially.
  - Safe Postman sandbox emulation (`pm.environment.set`, `pm.test`, `pm.expect`).
  - Automatic authentication token extraction (`token`, `access_token`, `jwt`) and dynamic propagation across subsequent requests (`Authorization: Bearer {{token}}`).
  - Real-time **Active Token & Variable Vault** drawer.

- **Multi-Collection API Comparator**:
  - Compare baseline API specifications against migrated/new services.
  - 5 Comparison Modes: `EXACT`, `STRUCTURAL`, `VALUE`, `SCHEMA`, and `FLEXIBLE`.
  - Configurable ignored dynamic fields (e.g. `timestamp`, `requestId`, `token`).
  - Deep JSON path diffing and header mismatch detection.

- **Executive QA Reports Hub**:
  - Production-ready reports inspired by high-density enterprise QA specifications.
  - Master API Results Matrix (`#`, `API/Scenario`, `Status`, `Baseline HTTP`, `New HTTP`, `Header Diffs`, `Body Diffs`, `Latency`).
  - Deep Endpoint Breakdowns: Section 01 Request Payloads, Section 02 Side-by-Side Response Bodies, Section 03 Differences & Discrepancies.
  - **Multi-Format Export**:
    - 🌐 **Interactive Standalone HTML Report** (Self-contained with search & collapsible diffs)
    - 🖨️ **Print / PDF Preview**
    - 📊 **Excel / CSV Data Sheet**
    - 🧪 **JUnit XML (CI/CD integration)**
    - 📄 **Raw JSON Data**

- **Recursive Collection Importer**:
  - Supports Postman Collections v2.1 (with multi-level nested folders, request bodies, pre-request & test scripts).
  - Supports OpenAPI 3.0 / Swagger JSON specifications.

- **cURL Command Matcher**:
  - Paste any two cURL commands to instantly compare headers, parameters, methods, and JSON payloads.

- **Built-in Mock Server Engine**:
  - Create and configure dynamic mock endpoints with customizable status codes, latency delays, and response bodies.

- **Control Center & Audit History**:
  - Real-time dashboard connected directly to PostgreSQL database metrics.
  - 1-Click **"Clear All Data"** option in the sidebar to reset database state.

---

## 🛠️ Technology Stack

- **Frontend & Fullstack Framework**: Next.js 15 (App Router, Turbopack, React 19)
- **Database & ORM**: PostgreSQL with Prisma ORM
- **Styling**: Vanilla CSS (Tailored dark mode design tokens, glassmorphism, responsive tables)
- **Engines**: Deep JSON diff engine, safe script sandbox, dynamic variable replacer (`{{$uuid}}`, `{{$timestamp}}`, `{{var}}`)

---

## 💻 Getting Started Locally

### 1. Prerequisites
- Node.js (v18+)
- PostgreSQL installed and running locally on port `5432`

### 2. Configure Database
Create a `.env` file in the project root:
```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/apiforge_db?schema=public"
```

### 3. Push Database Schema
```bash
npx prisma db push
```

### 4. Run the Development Server
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 📄 License
This project is licensed under the MIT License.
