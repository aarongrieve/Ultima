# Ultima

The Ultima operator network: a directory of 600+ cleaning companies with filtering, dispatch search, callouts, compliance documents and an operator portal. Rebuilt from the Bubble app `ultima-38065`.

**Everything runs on Cloudflare:** one Worker serves the React app and its API, **D1** holds the data, **R2** holds uploaded documents, and a **Cron Trigger** sends the daily reminders. Email goes through **Resend**; postcodes come from **postcodes.io** and drive times from **Geoapify**.

## What's in here

| Path | What it is |
|---|---|
| `src/` | The React app (Vite, TypeScript, Tailwind) |
| `src/pages/admin/` | Staff screens: dashboard, operators list and detail, document review, filters and job types, users |
| `src/pages/Dispatch.tsx`, `Callouts.tsx` | Find operators by postcode and radius, log calls, create and escalate callouts |
| `src/pages/portal/` | Operator portal: duty details and document uploads |
| `worker/` | The API (Hono on Cloudflare Workers): sign-in, permissions, every route, daily reminders |
| `migrations/` | The D1 database schema |
| `scripts/import-from-bubble.mjs` | Copies all data and documents from Bubble (safe to re-run) |
| `scripts/security-test.mjs` | Checks what each role can and can't reach (local only) |

## Sign-in and permissions

People sign in with a **one-time email link** (no passwords to manage or leak). Links expire after 20 minutes and work once; sessions last 30 days. Every API route checks the user's role, mirroring the Bubble privacy rules:

| Role | Can do |
|---|---|
| **Admin / Super admin** (staff) | Everything |
| **Dispatcher** | Dispatch search (contact and dispatch fields only, no rank or notes), operator checks, dispatch log, callouts |
| **Operator** (company member) | Their own company's duty details and documents only. Company admins can edit duty details and availability |
| Not signed in | Nothing |

Disabling a user or revoking dispatch access takes effect immediately.

## One-time setup

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up), a free [Resend account](https://resend.com) and your Geoapify key (the one in Bubble's API Connector).

```bash
npm install
npx wrangler login                      # opens the browser

npx wrangler d1 create ultima           # copy the database_id it prints into wrangler.jsonc
npx wrangler r2 bucket create ultima-files
npm run db:migrate                      # creates the tables

npx wrangler secret put RESEND_API_KEY
npx wrangler secret put GEOAPIFY_API_KEY
npm run deploy                          # prints your https://ultima.<subdomain>.workers.dev address
```

Then in `wrangler.jsonc` set `APP_URL` to that address (or your own domain later) and `EMAIL_FROM` to an address on a domain you've verified in Resend, and run `npm run deploy` again.

**Auto-deploy on every push (optional):** Cloudflare dashboard → Workers & Pages → `ultima` → Settings → Build → connect `aarongrieve/ultima`, build command `npm run build`, deploy command `npx wrangler deploy`.

### Bring the data across from Bubble

1. In Bubble: **Settings → API**, tick **Enable Data API**, tick every data type, and **Generate a new API token**.
2. Run (this reads from Bubble only; nothing in Bubble changes):
   ```bash
   BUBBLE_API_TOKEN=... npm run import:bubble
   ```
   It copies every record into D1 and every document into R2, and can be re-run any time; do it once more just before switching over. Use `BUBBLE_VERSION=live` once the Bubble app has live data.

### Make yourself an admin

If your Bubble user wasn't already an admin:

```bash
npx wrangler d1 execute ultima --remote --command "UPDATE users SET account_role='super_admin', ultima_admin=1 WHERE email='you@example.com'"
```

(Add `INSERT INTO users (id, email, account_role, ultima_admin) VALUES (lower(hex(randomblob(16))), 'you@example.com', 'super_admin', 1);` first if you don't exist yet.) Everyone else can then be invited from the **Users** page or an operator's page.

## Working on it locally

```bash
cp .dev.vars.example .dev.vars          # DEV_LOGIN_LINKS=true shows sign-in links on screen
npm run db:migrate:local
BUBBLE_API_TOKEN=... npm run import:bubble -- --local   # optional: copy Bubble data locally
npm run dev:api                         # API on http://localhost:8787 (keep running)
npm run dev                             # app on http://localhost:5173
npm run test:security                   # role-by-role checks against the local API
```

## Costs and limits (Cloudflare free plan, checked December 2026)

| | Free | Ultima's use |
|---|---|---|
| Workers | 100,000 requests a day, 10 ms CPU per request | A few thousand requests a day |
| D1 | 500 MB per database, 5M reads and 100k writes a day, 7-day point-in-time restore | A few MB |
| R2 | 10 GB storage, free downloads | Documents; years of headroom |
| Resend | 3,000 emails a month, 100 a day | Invites, sign-in links, reminders |

**Workers Paid ($5/month)** raises the backup window to 30 days and the CPU limit; worth switching on at go-live.

## Going live checklist

- [ ] Re-run the Bubble import against the latest data.
- [ ] Verify your sending domain in Resend and set `EMAIL_FROM`.
- [ ] Add your own domain (Workers & Pages → `ultima` → Settings → Domains & Routes) and update `APP_URL`.
- [ ] Consider Workers Paid ($5/month) for 30-day database restore.
- [ ] Each staff member and dispatcher has signed in once.
