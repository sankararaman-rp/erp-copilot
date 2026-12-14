# ERP Consultant Copilot

A chat app for ERP consultants with client agents, a role-based admin console and an ERP
database (30 companies, 11 linked collections, ~4,000 records) stored in **MongoDB**.

- **Backend:** Node.js + Express, MongoDB driver, JWT sign-in, bcrypt password hashes
- **Frontend:** plain HTML/CSS/JavaScript in `public/` (no build step)
- **Admin dashboard:** live receivables, payables and profitability signals with one-click Copilot analysis, alongside recent activity.
- **ERP Data:** the sample rows in `data/erp_copilot_mysql.sql` are imported into MongoDB.
  The admin console lists every collection (Companies included) as a card; opening a company
  from the Companies collection shows only that company's records. New records are saved
  directly to MongoDB. Chat uses a fresh snapshot from MongoDB for SQL queries.

## Project structure

```
erp-copilot/
├─ server/
│  ├─ index.js            Entry point: connect, seed if empty, start server
│  ├─ app.js              Express app: /api routes + static files
│  ├─ config.js           Environment variables
│  ├─ db.js               MongoDB connection
│  ├─ seed-lib.js         Imports data/erp_copilot_mysql.sql and demo users into MongoDB
│  ├─ erp.js              Collection names and primary keys
│  ├─ audit.js            Audit log writer
│  ├─ policy.js           User-role permissions
│  ├─ middleware/auth.js  JWT check, admin check
│  └─ routes/
│     ├─ auth.js          Email/password and Google/Apple OAuth, /me
│     ├─ users.js         User management (admin)
│     ├─ data.js          ERP snapshot, record creation + admin changes
│     └─ admin.js         Audit log, permissions, restore sample data
├─ public/
│  ├─ index.html
│  ├─ css/styles.css
│  └─ js/app.js           The whole web app (section at the end talks to the API)
├─ scripts/seed.js        npm run seed / seed:reset
├─ data/erp_copilot_mysql.sql   Sample ERP data (also loads into MySQL 8)
├─ docs/ERP_Copilot_Test_Cases.xlsx
├─ Dockerfile, docker-compose.yml, render.yaml
└─ .vscode/               Launch configs, tasks, recommended extensions
```

## 1. Prerequisites

- [Node.js 20 LTS](https://nodejs.org) and [VS Code](https://code.visualstudio.com)
- A MongoDB database, either:
  - **MongoDB Atlas free tier (M0):** create a cluster, a database user, allow network access
    from `0.0.0.0/0`, then copy the connection string; or
  - **Local, fully open source:** `docker run -d --name mongo -p 27017:27017 mongo:7`
    (or install MongoDB Community Server).

## 2. Run locally

```bash
npm install
cp .env.example .env        # Windows: copy .env.example .env
# edit .env: set MONGODB_URI and JWT_SECRET
npm run seed                # loads ERP data and demo users
npm run dev                 # http://localhost:3000
```

The server imports the sample ERP rows automatically when the MongoDB `companies`
collection is empty. `npm run seed` reimports the SQL sample data and **replaces all
existing ERP collection rows**; use it only when you intend to reset that data.
When `ERP_SCHEMA_VERSION` in `server/erp.js` changes, the server reloads the sample ERP data
once on start (records added through the admin console are replaced).

### ERP data model

| Collection | Holds | Links to |
|---|---|---|
| `companies` | Client companies whose ERP is being migrated | `currency` → `fx_rates` |
| `erp_modules`, `items`, `budgets` | Per-company modules, items, budgets | `company_id` → `companies` |
| `chart_of_accounts` | GL accounts | `company_id` → `companies` |
| `partners` | The company's customers (`partner_type = 'Customer'`) and vendors (`'Vendor'`) | `company_id` → `companies` |
| `documents` | Invoices (`doc_type = 'Invoice'`, AR) and bills (`'Bill'`, AP) | `partner_id` → `partners` |
| `payments` | Money received or paid | `document_id` → `documents` |
| `journal_entries` | GL postings | `account_id` → `chart_of_accounts` |
| `financial_statements` | Yearly P&L and balance sheet | `company_id` → `companies`, `currency` → `fx_rates` |
| `fx_rates` | Currency to USD rates | — |

A company is the consultant's client; its customers and vendors are business partners of that
company. Invoices must link to a customer and bills to a vendor of the same company.
An exchange rate that companies or statements still use can't be deleted.

In VS Code you can also press **F5** and pick **Start server**, or run tasks from
**Terminal › Run Task**. With Docker only: `docker compose up --build`.

### Demo accounts

| Role | Sign in with | Account |
|---|---|---|
| Admin | Email | admin@demo.com / Admin@123 |
| User | Email | consultant@demo.com / Test@123 |
| Suspended | Email | suspended@demo.com / Test@123 |

These passwords are public, so demo accounts exist only when `DEMO_ACCOUNTS=true`, which is the
default locally and off in production (`NODE_ENV=production` or on Render). When they are off,
a demo account that still has its published password is suspended on start-up. Create the
real administrator with `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 10 characters with a
letter and a number).

### Configure Google and Apple sign-in

Google and Apple use their real OAuth account-selection pages. The app does not read accounts
from the browser directly. After a provider verifies an email, a first-time user chooses a
password; the app stores a bcrypt hash and links the verified provider identity to that normal
User account. The same account can later sign in with either the provider or email/password.

Set the provider credentials in `.env` (or your hosting provider's secret environment settings),
never in frontend code:

- Google Cloud OAuth web client: set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; add
  `<APP_BASE_URL>/api/auth/oauth/google/callback` as an authorized redirect URI.
- Apple Sign in with Apple Services ID: set `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
  and `APPLE_PRIVATE_KEY`; add `<APP_BASE_URL>/api/auth/oauth/apple/callback` as a return URL.
- Set `APP_BASE_URL` to the exact public origin, such as `https://your-app.example.com`.
  The local callback URLs and environment variable names are listed in `.env.example`.

The OAuth callback URLs must match the provider-console settings exactly. Apple sign-in also
requires an Apple Developer account and a Services ID/key. Without provider credentials, the
social buttons show a configuration error; email/password sign-in and account creation remain available.

## 3. Deploy for free (Render + MongoDB Atlas)

1. Push this folder to a GitHub repository (`.env` is ignored, so secrets stay local).
2. On [render.com](https://render.com): **New › Blueprint**, choose the repo. Render reads
   `render.yaml`. Paste your Atlas connection string for `MONGODB_URI`, and set
   `ADMIN_EMAIL` / `ADMIN_PASSWORD` for the first administrator.
3. Wait for the deploy. Your app is live at `https://<name>.onrender.com`.
   Free instances sleep when idle; the first request after a pause takes ~30 seconds.

The server seeds an empty database on first start. Alternatives: Koyeb, Fly.io, or any VPS
with `docker compose up -d`.

## API reference

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | /api/auth/check-email | anyone | Which sign-in method an email uses |
| POST | /api/auth/login | anyone | Email + password → token (5 failures = 30 s lockout) |
| GET | /api/auth/oauth/:provider/start | anyone | Begin real Google or Apple OAuth |
| GET/POST | /api/auth/oauth/:provider/callback | provider | Verify OAuth callback and create a short-lived sign-in/enrollment ticket |
| GET | /api/auth/oauth/pending | anyone | Read the verified profile for first-time password setup |
| POST | /api/auth/oauth/complete | anyone | Create a normal User account with a password and linked provider |
| POST | /api/auth/oauth/exchange | anyone | Complete a provider sign-in for an existing linked account |
| GET | /api/auth/me | signed in | Current user and permissions |
| GET | /api/data/snapshot | admin | All ERP collections (ERP Data pages, SQL export) |
| GET | /api/data/chat-data | signed in | The same ERP records, read-only, for answering chat questions |
| POST | /api/data/records | admin | Create a validated ERP record in MongoDB; duplicate IDs and identical records are rejected |
| DELETE | /api/data/records/:table/:id | admin | Delete an ERP record and related rows marked `ON DELETE CASCADE` in the SQL schema |
| POST | /api/data/changes | admin | Apply deletes/upserts confirmed in Chat |
| GET/POST | /api/users | admin | List / create users |
| PATCH/DELETE | /api/users/:id | admin | Edit role, name, status / delete |
| POST | /api/users/:id/reset-password | admin | Set a random one-time temporary password and sign the user out |
| GET | /api/admin/audit | admin | Audit log |
| GET/PUT | /api/admin/policy | admin | User permissions |
| POST | /api/admin/restore-db | admin | Restore the sample ERP data |

Send `Authorization: Bearer <token>` on protected routes. The ERP Data screen shows company
and collection cards; opening a collection under a company filters records to that company.
Deleting a company or a referenced record also removes dependent records where the SQL schema
declares `ON DELETE CASCADE`. ERP collection primary keys have unique MongoDB indexes.

## Tests

Automated tests live in a separate project. Manual test cases are in
`docs/ERP_Copilot_Test_Cases.xlsx`.

## Before real production use

- Set a strong `JWT_SECRET` and configure the provider credentials and public callback URLs.
- Security built in: strict Content-Security-Policy and other Helmet headers, HSTS on HTTPS,
  per-IP rate limits on sign-in endpoints (`AUTH_RATE_LIMIT`) and the whole API
  (`API_RATE_LIMIT`), bcrypt (cost 12) with common-password checks, server-side session
  revocation on logout, password reset, role change and suspension, and `no-store` on API
  responses. Behind a proxy other than Render, set `TRUST_PROXY` to the number of proxy hops.
- `/api/auth/check-email` reveals whether an account exists (but not its name); remove it if that matters.
- The sign-in token is kept in browser storage, so the CSP is what protects it from injected scripts.
- Agents, documents, chats, prompts and schedules are still stored in each browser
  (localStorage). Users, permissions, the audit log and the ERP database are on the server.
- Nova Live AI answers come from a free open-source LLM through `/api/ai`, using any
  OpenAI-compatible endpoint: Groq's free tier with the open-weight gpt-oss-120b by default (set
  `AI_API_KEY`), OpenRouter free models, or Ollama on your own machine (`AI_BASE_URL`,
  `AI_MODEL`; see `.env.example`). Requests are limited to 20 per
  user per minute, and the User role needs "Nova Live AI" allowed in Admin › Settings. Without a
  key the app uses its offline Nova Local answers. Voice input and read-aloud still only work
  inside claude.ai.
