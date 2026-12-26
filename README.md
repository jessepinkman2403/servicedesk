# ServiceDesk: Customer Complaints & Service Management

Built for the Vibeathon E2E 2026 brief. Customers report problems, the helpdesk assigns technicians, technicians log and resolve the work, customers rate it, and managers see the whole picture.

**Live site:** https://servicedesk-zxlj.onrender.com (free hosting, so the first load can take about a minute)

![Manager dashboard](docs/screenshots/03-manager-dashboard.png)

## Run it locally

Needs Node.js 22.9 or newer. No database install is needed: without `DATABASE_URL` the app uses PGlite, which is PostgreSQL running inside Node, and stores data in `./data`.

```
npm install
npm run build
npm start        # http://localhost:4000
```

For development with live reload, use `npm run dev` and open http://localhost:5173. To reset the demo data, stop the app and delete the `data` folder. To change settings, copy `.env.example` to `.env`.

## Demo accounts (fictional data)

The local password is `Demo@1234`. On a live site, set your own with `DEMO_PASSWORD` and give it to the judges privately.

| Role | Email | Can do |
|---|---|---|
| Customer | customer@demo.test, customer2@demo.test | Submit, edit while new, message, confirm the fix, rate, reopen. Sees own tickets only |
| Helpdesk agent | agent@demo.test | See all tickets, edit, assign and reassign, message, close, export CSV |
| Technician | technician@demo.test, technician2@demo.test | See assigned tickets only, update status, log work, resolve |
| Service manager | manager@demo.test | Everything the helpdesk can, plus move work forward, trends and technician performance |

## Business rules

- Status flow: New → Assigned → In progress ⇄ On hold → Resolved → Closed. Every change is saved in the history.
- SLA targets: Urgent 8 h, High 24 h, Medium 72 h, Low 120 h. A ticket is overdue when it is past its due date and not resolved or closed.
- Resolving needs a description of the fix. Putting a ticket on hold needs a reason.
- A closed ticket can be rated once per closure.
- The customer can reopen a resolved or closed ticket within 7 days, at most twice. Reopening restarts the SLA.
- Reassigning to a different technician returns the ticket to Assigned.

## Architecture

```
Browser (React) → Express REST API → PostgreSQL
                        └→ rule-based assistant (no external calls)
```

| Path | Contents |
|---|---|
| `client/src` | React screens and shared components |
| `server/app.js` | Routes, validation, permissions |
| `server/rules.js` | Status moves and reopen rules |
| `server/assistant.js` | FAQ answers and category/priority suggestions |
| `server/schema.sql` | Tables and constraints, applied at startup |
| `test/api.test.js` | Acceptance and security tests |

**Data model:** `users` belong to `roles`. `tickets` belong to a customer, a category and an SLA priority, and may have a technician. Each ticket has `assignments`, `ticket_comments`, `work_logs`, `status_history`, `feedback`, `notifications` and at most one image in `attachments`.

**Main API routes** (all under `/api`; errors return `{ error, fields? }`):

| Route | Purpose |
|---|---|
| `POST /auth/register`, `/auth/login`, `/auth/logout`, `GET /auth/me` | Accounts |
| `GET /tickets`, `POST /tickets`, `GET /tickets/:id`, `PATCH /tickets/:id` | List, create, read, edit |
| `POST /tickets/:id/assign`, `/status`, `/comments`, `/worklogs`, `/feedback`, `/reopen` | Workflow |
| `GET /tickets/export.csv`, `GET /dashboard`, `GET /notifications` | Reports and alerts |
| `POST /assistant/chat`, `/assistant/suggest` | Assistant |

**Security:** bcrypt password hashes, signed session in an HttpOnly SameSite cookie, role checks and ticket visibility enforced on the server, Zod validation, parameterised SQL, login rate limit, security headers, image type checked from file contents, and CSV formula escaping.

## Tests

`npm test` runs the suite on an in-memory database. To use a PostgreSQL server, set `TEST_DATABASE_URL` to an **empty, disposable** database.

| Acceptance criterion | Test |
|---|---|
| Unique ticket number | 1 |
| Customers see only their own tickets, staff follow roles | 2 |
| Status changes recorded | 3 |
| Manager assigns, reassigns and sees overdue | 4 |
| Closed tickets rated and reopened under rules | 5 |
| Dashboard counts match records | 6 |

## Deploy to Render

1. Push this folder to a GitHub repository.
2. In Render choose **New → Blueprint** and select the repository. `render.yaml` creates the web service and the database.
3. Enter a `DEMO_PASSWORD` when asked. The session secret is generated for you.
4. Open the HTTPS address and sign in as each role, including from a phone on another network.

Check Render's current free plan limits before relying on them: free services sleep when idle, and free databases expire.

## Known limitations

- The assistant is rule-based and matches keywords. It is not an AI model.
- Alerts are in-app only and refresh every 20 seconds. There is no email or WhatsApp.
- Staff accounts come from the demo data. There is no screen for managing staff.
- There is no password reset.
- One image per ticket, stored in the database.
- The schema only creates missing tables. Later changes to existing tables need a migration.

## Disclosure

The code, tests and documentation were generated with Claude Code (Anthropic). Libraries: React, React Router, Recharts, Vite, Express, Zod, Helmet, express-rate-limit, cookie-parser, jsonwebtoken, bcryptjs, node-postgres, PGlite and concurrently.
