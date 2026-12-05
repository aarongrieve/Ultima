import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { csrfGuard, loadUser, requireUser, sendSignInLink, signOut, verifySignIn, type AppEnv } from './auth'
import { PostcodeServiceError, type Env } from './lib'
import { runDailyReminders } from './reminders'
import admin from './routes/admin'
import dispatch from './routes/dispatch'
import portal from './routes/portal'

const app = new Hono<AppEnv>().basePath('/api')

app.use('*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
})
app.use('*', loadUser)
app.use('*', csrfGuard)

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  if (err instanceof PostcodeServiceError) return c.json({ error: err.message }, 503)
  console.error(err)
  return c.json({ error: 'Something went wrong. Please try again.' }, 500)
})

// ---------------------------------------------------------------------------
// Sign-in (email links only: no passwords to leak or reset)
// ---------------------------------------------------------------------------
app.post('/auth/link', async (c) => {
  const { email } = await c.req.json<{ email: string }>()
  return c.json(await sendSignInLink(c.env, email ?? ''))
})
app.post('/auth/verify', async (c) => {
  const { token } = await c.req.json<{ token: string }>()
  await verifySignIn(c, token ?? '')
  return c.json({ ok: true })
})
app.post('/auth/logout', async (c) => {
  await signOut(c)
  return c.json({ ok: true })
})
app.get('/me', (c) => {
  const u = c.get('user')
  if (!u) return c.json({ user: null })
  return c.json({
    user: {
      id: u.id, email: u.email, full_name: u.full_name, account_role: u.account_role,
      isStaff: u.isStaff, canDispatch: u.canDispatch, isOperator: Boolean(u.membership),
      company_admin: u.membership?.company_admin ?? false,
    },
  })
})

// ---------------------------------------------------------------------------
// Reference data for any signed-in user
// ---------------------------------------------------------------------------
app.get('/filters', async (c) => {
  requireUser(c)
  const { results } = await c.env.DB.prepare(`SELECT id, name, category, archived FROM operator_filters ORDER BY category, name COLLATE NOCASE`).all<Record<string, unknown>>()
  return c.json(results.map((f) => ({ ...f, archived: Boolean(f.archived) })))
})
app.get('/job-types', async (c) => {
  requireUser(c)
  const { results } = await c.env.DB.prepare(`SELECT id, name, archived FROM dispatch_job_types ORDER BY name COLLATE NOCASE`).all<Record<string, unknown>>()
  return c.json(results.map((j) => ({ ...j, archived: Boolean(j.archived) })))
})

// Document files: staff, or members of the owning company.
app.get('/files/:evidenceId', async (c) => {
  const u = requireUser(c)
  const ev = await c.env.DB.prepare(`SELECT company_id, file_key, file_name, legacy_file_url FROM evidence_submissions WHERE id = ?`)
    .bind(c.req.param('evidenceId'))
    .first<{ company_id: string; file_key: string | null; file_name: string | null; legacy_file_url: string | null }>()
  if (!ev || !(u.isStaff || u.membership?.company_id === ev.company_id)) throw new HTTPException(404, { message: 'File not found' })
  if (!ev.file_key) {
    const legacy = ev.legacy_file_url?.replace(/^failed:/, '')
    if (legacy && /^https:\/\//.test(legacy)) return c.redirect(legacy)
    throw new HTTPException(404, { message: 'File not found' })
  }
  const obj = await c.env.FILES.get(ev.file_key)
  if (!obj) throw new HTTPException(404, { message: 'File not found' })
  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('Content-Disposition', `inline; filename="${(ev.file_name ?? 'document').replace(/"/g, '')}"`)
  headers.set('Cache-Control', 'private, no-store')
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(obj.body, { headers })
})

app.route('/admin', admin)
app.route('/dispatch', dispatch)
app.route('/portal', portal)

app.all('*', (c) => c.json({ error: 'Not found' }, 404))

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runDailyReminders(env))
  },
} satisfies ExportedHandler<Env>
