# ERP Consultant Copilot

A chat app for ERP consultants with client agents, a role-based admin console and an ERP
database (30 companies, 13 collections, ~4,000 records) stored in **MongoDB**.

- **Backend:** Node.js + Express, MongoDB driver, JWT sign-in, bcrypt password hashes
- **Frontend:** plain HTML/CSS/JavaScript in `public/` (no build step)
- **Admin dashboard:** live receivables, payables and profitability signals with one-click Copilot analysis, alongside recent activity.
- **ERP Data:** the sample rows in `data/erp_copilot_mysql.sql` are imported into MongoDB.
  The admin console shows companies as cards, opens company-specific collections, and saves
  newly created records directly to MongoDB. Chat uses a fresh snapshot from MongoDB for SQL queries.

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
│     ├─ auth.js          Sign-in, simulated Google/Apple, /me
│     ├─ users.js         User management (admin)
│     ├─ data.js          ERP snapshot, record creation + admin changes
│     └─ admin.js         Audit log, permissions, restore sample data
├─ public/
│  ├─ index.html
│  ├─ css/styles.css
│  └─ js/app.js           The whole web app (section at the end talks to the API)
├─ scripts/seed.js        npm run seed / seed:reset
├─ data/erp_copilot_mysql.sql   Sample ERP data (also loads into MySQL 8)
├─ tests/                 End-to-end test with an in-memory database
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

In VS Code you can also press **F5** and pick **Start server**, or run tasks from
**Terminal › Run Task**. With Docker only: `docker compose up --build`.

### Demo accounts

| Role | Sign in with | Account |
|---|---|---|
| Admin | Email | admin@demo.com / Admin@123 |
| User | Email | consultant@demo.com / Test@123 |
| User | Google (simulated) | priya.sharma@gmail.com |
| User | Apple (simulated) | rahul.iyer@icloud.com |
| Suspended | Email | suspended@demo.com / Test@123 |

## 3. Deploy for free (Render + MongoDB Atlas)

1. Push this folder to a GitHub repository (`.env` is ignored, so secrets stay local).
2. On [render.com](https://render.com): **New › Blueprint**, choose the repo. Render reads
   `render.yaml`. Paste your Atlas connection string for `MONGODB_URI`.
3. Wait for the deploy. Your app is live at `https://<name>.onrender.com`.
   Free instances sleep when idle; the first request after a pause takes ~30 seconds.

The server seeds an empty database on first start. Alternatives: Koyeb, Fly.io, or any VPS
with `docker compose up -d`.

## API reference

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | /api/auth/check-email | anyone | Which sign-in method an email uses |
| POST | /api/auth/login | anyone | Email + password → token (5 failures = 30 s lockout) |
| GET | /api/auth/sso-accounts | anyone | Simulated Google/Apple account chooser (`DEMO_SSO`) |
| POST | /api/auth/sso | anyone | Simulated Google/Apple sign-in |
| GET | /api/auth/me | signed in | Current user and permissions |
| GET | /api/data/snapshot | signed in | All ERP collections |
| POST | /api/data/records | admin | Create a validated ERP record in MongoDB; duplicate IDs and identical records are rejected |
| DELETE | /api/data/records/:table/:id | admin | Delete an ERP record and related rows marked `ON DELETE CASCADE` in the SQL schema |
| POST | /api/data/changes | admin | Apply deletes/upserts confirmed in Chat |
| GET/POST | /api/users | admin | List / create users |
| PATCH/DELETE | /api/users/:id | admin | Edit role, name, status / delete |
| POST | /api/users/:id/reset-password | admin | Set temporary password |
| GET | /api/admin/audit | admin | Audit log |
| GET/PUT | /api/admin/policy | admin | User permissions |
| POST | /api/admin/restore-db | admin | Restore the sample ERP data |

Send `Authorization: Bearer <token>` on protected routes. The ERP Data screen shows company
and collection cards; opening a collection under a company filters records to that company.
Deleting a company or a referenced record also removes dependent records where the SQL schema
declares `ON DELETE CASCADE`. ERP collection primary keys have unique MongoDB indexes.

## Tests

`npm test` starts the server on an in-memory database and checks the API, sign-in, roles,
ERP record creation landing in MongoDB, admin changes, and user restrictions. Manual cases are
in `docs/ERP_Copilot_Test_Cases.xlsx`.

## Before real production use

- Set a strong `JWT_SECRET` and `DEMO_SSO=false`.
- Replace simulated Google/Apple sign-in with real OAuth (for example Passport.js with
  `passport-google-oauth20`; Sign in with Apple needs an Apple Developer account).
- `/api/auth/check-email` reveals whether an account exists; remove it if that matters.
- Agents, documents, chats, prompts and schedules are still stored in each browser
  (localStorage). Users, permissions, the audit log and the ERP database are on the server.
- Nova Live AI, voice input and read-aloud only work inside claude.ai; elsewhere the app
  uses its offline answers and hides those buttons.
