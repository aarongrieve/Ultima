# Ultima

The Ultima operator network: a directory of 600+ cleaning companies with filtering, dispatch search, callouts, compliance documents and an operator portal. Rebuilt from the Bubble app `ultima-38065`.

**Stack:** React + Vite + TypeScript + Tailwind (front end) · Supabase (Postgres, PostGIS, auth, file storage, Edge Functions, scheduled jobs) · Cloudflare (hosting) · Resend (email) · postcodes.io and Geoapify (postcodes and drive times).

## What's in here

| Path | What it is |
|---|---|
| `src/pages/admin/` | Staff screens: dashboard, operators list and detail, document review, filters and job types, users |
| `src/pages/Dispatch.tsx` | Find operators by job postcode and radius, call down the list, log outcomes |
| `src/pages/Callouts.tsx` | Jobs that need an operator; assign and escalate |
| `src/pages/portal/` | Operator portal: company duty details and document uploads |
| `supabase/migrations/` | Database tables, security rules (row-level security) and the radius search |
| `supabase/functions/` | Server code: drive times, invites, renewal requests, daily reminders |
| `scripts/import-from-bubble.mjs` | Copies all data from Bubble into Supabase (safe to re-run) |
| `scripts/security-test.mjs` | Checks each role can see only what it should (local database only) |

## Who can see what

These mirror the Bubble privacy rules.

| Role | Can do |
|---|---|
| **Admin / Super admin** (staff) | Everything |
| **Dispatcher** | Dispatch search (contact and dispatch fields only, no rank or notes), operator checks, dispatch log, callouts |
| **Operator** (company member) | See their own company's duty details and documents. Company admins can edit duty details and availability |
| Anyone not signed in | Nothing |

## One-time setup

### 1. Supabase (database, login, files)

1. Create a project at [supabase.com](https://supabase.com/dashboard) (free plan, region **London**). Save the database password somewhere safe.
2. In **Project settings → API**, copy the **Project URL** and the **anon public** key.
3. Apply the database:
   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npm run db:push
   ```
4. In **Authentication → URL configuration**, set **Site URL** to your app's address (for example `https://ultima.YOUR-SUBDOMAIN.workers.dev`) and add `http://localhost:5173/**` to the redirect URLs.
5. Deploy the server functions and set their secrets:
   ```bash
   npx supabase secrets set APP_URL=https://your-app-address GEOAPIFY_API_KEY=... RESEND_API_KEY=... EMAIL_FROM="Ultima <dispatch@yourdomain.co.uk>" CRON_SECRET=$(openssl rand -hex 24)
   npm run functions:deploy
   ```
6. Turn on the daily reminders. In the **SQL editor**, run (using the same `CRON_SECRET` value):
   ```sql
   select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'project_url');
   select vault.create_secret('THE_CRON_SECRET', 'cron_secret');
   ```

### 2. Email (Resend)

Sign up at [resend.com](https://resend.com), verify your sending domain, and create an API key (used above). Free plan: 3,000 emails a month, 100 a day.

For login emails (invites and sign-in links), also point Supabase at Resend: **Authentication → Emails → SMTP settings**, host `smtp.resend.com`, port `465`, user `resend`, password = your Resend API key. Supabase's built-in email is heavily rate limited, so this matters before go-live.

### 3. Hosting (Cloudflare)

1. In the [Cloudflare dashboard](https://dash.cloudflare.com) go to **Workers & Pages → Create → Import a repository** and pick `aarongrieve/ultima`.
2. Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
3. Under **Variables and secrets** (build variables), add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
4. Every push to `main` then deploys automatically. Add your own domain under **Settings → Domains & Routes** when ready.

### 4. Bring the data across from Bubble

1. In Bubble: **Settings → API**, tick **Enable Data API**, tick every data type in the list, and **Generate a new API token**.
2. In Supabase **Project settings → API**, copy the **service_role** key (keep this secret; never put it in the app or in git).
3. Run:
   ```bash
   BUBBLE_APP=ultima-38065 BUBBLE_VERSION=version-test BUBBLE_API_TOKEN=... \
   SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
   npm run import:bubble
   ```
   Use `BUBBLE_VERSION=live` once the Bubble app has live data. The import is safe to re-run; do it once more just before switching over.

Bubble passwords can't be exported, so everyone signs in the first time with **"Get a sign-in link"** on the login page, then sets a new password.

### 5. Make yourself an admin

After the import (or after adding yourself under **Authentication → Users**), run in the SQL editor:

```sql
update profiles set account_role = 'super_admin', ultima_admin = true where email = 'you@example.com';
```

## Working on it locally

```bash
npm install
cp .env.example .env.local   # fill in the Supabase URL and anon key
npm run dev                  # http://localhost:5173
```

To run a full local database (needs Docker): `npx supabase start`, then use the local URL and anon key it prints in `.env.local`. Check the security rules with:

```bash
ANON=<local anon key> SRV=<local service_role key> node scripts/security-test.mjs
```

## Going live checklist

- [ ] Upgrade Supabase to **Pro** ($25/month): daily backups and no pausing after a week of inactivity.
- [ ] Re-run the Bubble import against the latest data.
- [ ] Custom SMTP (Resend) set up for login emails.
- [ ] Custom domain on Cloudflare, and Supabase **Site URL** updated to it.
- [ ] Each staff member and dispatcher has signed in once.
