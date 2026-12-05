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

## One-time setup (all in the browser, no computer needed)

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up), a free [Resend account](https://resend.com) for sign-in emails, and your Geoapify key (the one in Bubble's API Connector).

1. **Database:** Cloudflare dashboard → Storage & databases → D1 → Create database, name `ultima`. Put the Database ID it shows into `database_id` in `wrangler.jsonc` (it isn't a secret).
2. **File storage:** R2 → Create bucket, name `ultima-files`.
3. **Connect the code:** Workers & Pages → Create → Import a repository → `aarongrieve/ultima`.
   - Build command: `npm run build`
   - Deploy command: `npm run deploy:cloudflare` (creates or updates the tables, then deploys)
   Every push to `main` now deploys automatically. The app's address is shown on the Worker's page (`https://ultima.<subdomain>.workers.dev`).
4. **Settings:** Worker → Settings → Variables and Secrets. Add as **Secret**:
   - `ADMIN_EMAIL`: your email. This address can always sign in and is made super admin.
   - `RESEND_API_KEY`: from Resend → API Keys. Without it no sign-in emails are sent.
   - `GEOAPIFY_API_KEY`: for drive times (optional; distances still work without it).
   Then set `APP_URL` in `wrangler.jsonc` to the app's address (links in emails use it), and `EMAIL_FROM` to an address on a domain you've verified in Resend. Until a domain is verified, Resend only delivers to your own Resend account email.

Keys are typed straight into Cloudflare. They never go in git or in chat.

### Bring the data across from Bubble

1. In Bubble: **Settings → API**, tick **Enable Data API**, tick every data type, and **Generate a new API token**. (This only allows reading; nothing in Bubble changes.)
2. Sign in to the new app with your `ADMIN_EMAIL`, open **Import from Bubble**, paste the token, choose Test or Live, and press **Start import**. Keep the page open until it says the files are done.

It copies every record into D1 and every document into R2 one page at a time, and can be re-run any time (records are updated, not duplicated). Do it once more just before switching over. The token is used for that import only and isn't stored.

Prefer a terminal? `BUBBLE_API_TOKEN=... npm run import:bubble` does the same from a computer.

### Everyone else

Invite staff and dispatchers from the **Users** page, and operators from each operator's page. People imported from Bubble can sign in with their email straight away.

## Working on it locally

```bash
cp .dev.vars.example .dev.vars          # DEV_LOGIN_LINKS=true shows sign-in links on screen
npm run db:migrate:local
npm run import:bubble -- --local       # optional: copy Bubble data locally (BUBBLE_API_TOKEN=...)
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
