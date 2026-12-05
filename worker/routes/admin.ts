import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { requireStaff, sendSignInLink, type AppEnv } from '../auth'
import { addDays, bool, lookupPostcode, now, today, uuid } from '../lib'
import { requestRenewal } from '../reminders'
import { IMPORT_STEPS, copyNextFile, importPage, type ImportStep } from '../importer'

const admin = new Hono<AppEnv>()

admin.use('*', async (c, next) => {
  requireStaff(c)
  await next()
})

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
admin.get('/metrics', async (c) => {
  const db = c.env.DB
  const since30 = addDays(-30)
  const stale = addDays(-90)
  const in30 = addDays(30).slice(0, 10)
  const q = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args)
  const r = await db.batch<{ n: number | null }>([
    q(`SELECT COUNT(*) n FROM operator_companies WHERE archived = 0`),
    q(`SELECT COUNT(*) n FROM operator_companies WHERE archived = 1`),
    q(`SELECT COUNT(*) n FROM operator_companies WHERE archived = 0 AND availability = 'available_for_callouts'`),
    q(`SELECT COUNT(*) n FROM operator_companies WHERE archived = 0 AND dispatch_latitude IS NULL`),
    q(`SELECT COUNT(*) n FROM operator_companies WHERE archived = 0 AND (profile_last_confirmed_at IS NULL OR profile_last_confirmed_at < ?)`, stale),
    q(`SELECT COUNT(*) n FROM evidence_submissions WHERE review_status = 'in_review'`),
    q(`SELECT COUNT(*) n FROM evidence_submissions WHERE review_status = 'approved' AND document_expiry_date BETWEEN ? AND ?`, today(), in30),
    q(`SELECT COUNT(*) n FROM callouts WHERE status <> 'assigned'`),
    q(`SELECT COUNT(*) n FROM dispatch_searches WHERE created_at > ?`, since30),
    q(`SELECT COUNT(*) n FROM dispatch_searches WHERE created_at > ? AND accepted_company_id IS NOT NULL`, since30),
    q(`SELECT ROUND(AVG(minutes_to_acceptance), 1) n FROM dispatch_searches WHERE created_at > ?`, since30),
  ])
  const keys = ['operators_active', 'operators_archived', 'operators_available', 'operators_missing_location', 'profiles_stale', 'evidence_in_review', 'evidence_expiring_30d', 'callouts_open', 'searches_30d', 'searches_accepted_30d', 'avg_minutes_to_acceptance_30d']
  return c.json(Object.fromEntries(keys.map((k, i) => [k, r[i].results[0]?.n ?? null])))
})

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------
const companyFields = [
  'company_name', 'archived', 'availability', 'available_until', 'rank', 'ranking_notes', 'duty_contact_name', 'duty_phone',
  'duty_email', 'backup_phone', 'website', 'postal_address', 'base_postcode', 'dispatch_postcode', 'dispatch_latitude',
  'dispatch_longitude', 'travel_radius_miles', 'service_restrictions', 'company_registration_number', 'vat_number',
  'waste_carrier_licence_number', 'membership_due_date', 'standardised_imported_notes',
] as const

function parseCompany<T extends Record<string, unknown>>(row: T) {
  return { ...row, archived: Boolean(row.archived), legacy_member_numbers: JSON.parse(String(row.legacy_member_numbers ?? '[]')) }
}

admin.get('/operators', async (c) => {
  const db = c.env.DB
  const [companies, links] = await db.batch([
    db.prepare(`SELECT id, company_name, archived, availability, rank, duty_contact_name, duty_phone, duty_email, base_postcode,
                dispatch_postcode, dispatch_latitude, profile_last_confirmed_at, legacy_member_numbers
                FROM operator_companies ORDER BY company_name COLLATE NOCASE`),
    db.prepare(`SELECT company_id, filter_id, link FROM company_filters`),
  ])
  const byCompany = new Map<string, { filter_id: string; link: string }[]>()
  for (const l of links.results as { company_id: string; filter_id: string; link: string }[]) {
    if (!byCompany.has(l.company_id)) byCompany.set(l.company_id, [])
    byCompany.get(l.company_id)!.push({ filter_id: l.filter_id, link: l.link })
  }
  return c.json((companies.results as Record<string, unknown>[]).map((r) => ({ ...parseCompany(r), company_filters: byCompany.get(String(r.id)) ?? [] })))
})

admin.post('/operators', async (c) => {
  const { company_name } = await c.req.json<{ company_name: string }>()
  if (!company_name?.trim()) throw new HTTPException(400, { message: 'Company name is required' })
  const id = uuid()
  await c.env.DB.prepare(`INSERT INTO operator_companies (id, company_name) VALUES (?, ?)`).bind(id, company_name.trim()).run()
  return c.json({ id })
})

admin.get('/operators/:id', async (c) => {
  const db = c.env.DB
  const id = c.req.param('id')
  const [co, links, approvals, evidence, members] = await db.batch([
    db.prepare(`SELECT * FROM operator_companies WHERE id = ?`).bind(id),
    db.prepare(`SELECT filter_id, link FROM company_filters WHERE company_id = ?`).bind(id),
    db.prepare(`SELECT a.id, a.job_type_id, a.valid_until, a.no_end_date, j.name AS job_type_name FROM operator_approvals a JOIN dispatch_job_types j ON j.id = a.job_type_id WHERE a.company_id = ?`).bind(id),
    db.prepare(`SELECT * FROM evidence_submissions WHERE company_id = ? ORDER BY created_at DESC`).bind(id),
    db.prepare(`SELECT m.id, m.invitation_email, m.invitation_sent_at, m.invitation_accepted_at, m.active, m.company_admin, u.email AS member_email
                FROM operator_memberships m LEFT JOIN users u ON u.id = m.member_id WHERE m.company_id = ? ORDER BY m.created_at`).bind(id),
  ])
  const row = co.results[0] as Record<string, unknown> | undefined
  if (!row) throw new HTTPException(404, { message: 'Operator not found' })
  return c.json({
    company: { ...parseCompany(row), company_filters: links.results },
    approvals: (approvals.results as Record<string, unknown>[]).map((a) => ({ ...a, no_end_date: Boolean(a.no_end_date) })),
    evidence: (evidence.results as Record<string, unknown>[]).map((e) => ({ ...e, required_for_work: Boolean(e.required_for_work) })),
    members: (members.results as Record<string, unknown>[]).map((m) => ({ ...m, active: Boolean(m.active), company_admin: Boolean(m.company_admin) })),
  })
})

admin.patch('/operators/:id', async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json<Record<string, unknown>>()
  const patch: Record<string, unknown> = {}
  for (const k of companyFields) if (k in body) patch[k] = body[k] === '' ? null : body[k]
  if ('archived' in patch) patch.archived = bool(patch.archived)

  if (typeof patch.dispatch_postcode === 'string' && patch.dispatch_postcode) {
    const p = await lookupPostcode(patch.dispatch_postcode, c.env.POSTCODES_API_URL)
    if (!p) throw new HTTPException(400, { message: `Couldn't find the postcode "${patch.dispatch_postcode}". Check it and try again.` })
    patch.dispatch_postcode = p.postcode
    patch.dispatch_latitude = p.latitude
    patch.dispatch_longitude = p.longitude
  } else if ('dispatch_postcode' in patch && !patch.dispatch_postcode) {
    patch.dispatch_latitude = null
    patch.dispatch_longitude = null
  }
  const keys = Object.keys(patch)
  if (!keys.length) return c.json({ ok: true })
  await c.env.DB.prepare(`UPDATE operator_companies SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((k) => patch[k]), now(), id)
    .run()
  return c.json({ ok: true })
})

admin.post('/operators/:id/filters', async (c) => {
  const { filter_id, link, on } = await c.req.json<{ filter_id: string; link: string; on: boolean }>()
  const db = c.env.DB
  if (on) await db.prepare(`INSERT OR IGNORE INTO company_filters (company_id, filter_id, link) VALUES (?, ?, ?)`).bind(c.req.param('id'), filter_id, link).run()
  else await db.prepare(`DELETE FROM company_filters WHERE company_id = ? AND filter_id = ? AND link = ?`).bind(c.req.param('id'), filter_id, link).run()
  return c.json({ ok: true })
})

admin.post('/operators/:id/approvals', async (c) => {
  const u = requireStaff(c)
  const { job_type_id, valid_until, no_end_date } = await c.req.json<{ job_type_id: string; valid_until: string | null; no_end_date: boolean }>()
  await c.env.DB.prepare(`INSERT INTO operator_approvals (id, company_id, job_type_id, valid_until, no_end_date, reviewed_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(uuid(), c.req.param('id'), job_type_id, valid_until || null, bool(no_end_date), u.id)
    .run()
  return c.json({ ok: true })
})

admin.delete('/approvals/:id', async (c) => {
  await c.env.DB.prepare(`DELETE FROM operator_approvals WHERE id = ?`).bind(c.req.param('id')).run()
  return c.json({ ok: true })
})

admin.post('/operators/:id/invite', async (c) => {
  const { email, company_admin } = await c.req.json<{ email: string; company_admin: boolean }>()
  const addr = String(email ?? '').trim().toLowerCase()
  if (!addr.includes('@')) throw new HTTPException(400, { message: 'Enter a valid email address' })
  const db = c.env.DB
  const companyId = c.req.param('id')
  const mid = uuid()
  const existing = await db.prepare(`SELECT id FROM users WHERE email = ?`).bind(addr).first<{ id: string }>()
  await db.batch([
    db.prepare(`INSERT INTO operator_memberships (id, company_id, member_id, invitation_email, invitation_sent_at, company_admin) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(mid, companyId, existing?.id ?? null, addr, now(), bool(company_admin)),
    db.prepare(`UPDATE operator_companies SET portal_invitation_id = ? WHERE id = ?`).bind(mid, companyId),
    ...(existing ? [db.prepare(`UPDATE users SET current_membership_id = COALESCE(current_membership_id, ?), account_role = COALESCE(account_role, 'operator') WHERE id = ?`).bind(mid, existing.id)] : []),
  ])
  const res = await sendSignInLink(c.env, addr, 'invite')
  return c.json(res)
})

admin.patch('/memberships/:id', async (c) => {
  const body = await c.req.json<{ active?: boolean; company_admin?: boolean }>()
  const sets: string[] = []
  const args: unknown[] = []
  if ('active' in body) { sets.push('active = ?'); args.push(bool(body.active)) }
  if ('company_admin' in body) { sets.push('company_admin = ?'); args.push(bool(body.company_admin)) }
  if (sets.length) await c.env.DB.prepare(`UPDATE operator_memberships SET ${sets.join(', ')} WHERE id = ?`).bind(...args, c.req.param('id')).run()
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Filters and job types (reads are in the shared routes; writes are staff only)
// ---------------------------------------------------------------------------
admin.post('/filters', async (c) => {
  const { name, category } = await c.req.json<{ name: string; category?: string }>()
  if (!name?.trim()) throw new HTTPException(400, { message: 'Name is required' })
  await c.env.DB.prepare(`INSERT INTO operator_filters (id, name, category) VALUES (?, ?, ?)`).bind(uuid(), name.trim(), category?.trim() || 'Services').run()
  return c.json({ ok: true })
})
admin.patch('/filters/:id', async (c) => {
  const b = await c.req.json<{ name?: string; archived?: boolean; category?: string }>()
  const db = c.env.DB
  if (b.name) await db.prepare(`UPDATE operator_filters SET name = ? WHERE id = ?`).bind(b.name.trim(), c.req.param('id')).run()
  if (b.category) await db.prepare(`UPDATE operator_filters SET category = ? WHERE id = ?`).bind(b.category.trim(), c.req.param('id')).run()
  if ('archived' in b) await db.prepare(`UPDATE operator_filters SET archived = ? WHERE id = ?`).bind(bool(b.archived), c.req.param('id')).run()
  return c.json({ ok: true })
})
admin.post('/job-types', async (c) => {
  const { name } = await c.req.json<{ name: string }>()
  if (!name?.trim()) throw new HTTPException(400, { message: 'Name is required' })
  await c.env.DB.prepare(`INSERT INTO dispatch_job_types (id, name) VALUES (?, ?)`).bind(uuid(), name.trim()).run()
  return c.json({ ok: true })
})
admin.patch('/job-types/:id', async (c) => {
  const b = await c.req.json<{ archived?: boolean }>()
  await c.env.DB.prepare(`UPDATE dispatch_job_types SET archived = ? WHERE id = ?`).bind(bool(b.archived), c.req.param('id')).run()
  return c.json({ ok: true })
})

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
admin.get('/users', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, email, full_name, account_role, ultima_admin, dispatcher_access_revoked, current_membership_id, disabled, last_sign_in_at, created_at FROM users ORDER BY email`,
  ).all<Record<string, unknown>>()
  return c.json(results.map((u) => ({ ...u, ultima_admin: Boolean(u.ultima_admin), dispatcher_access_revoked: Boolean(u.dispatcher_access_revoked), disabled: Boolean(u.disabled) })))
})

admin.patch('/users/:id', async (c) => {
  const me = requireStaff(c)
  const id = c.req.param('id')
  const b = await c.req.json<{ account_role?: string | null; dispatcher_access_revoked?: boolean; disabled?: boolean }>()
  if (id === me.id && ('account_role' in b || b.disabled)) throw new HTTPException(400, { message: "You can't change your own role or disable yourself" })
  const db = c.env.DB
  if ('account_role' in b) {
    const role = b.account_role || null
    if (role && !['super_admin', 'admin', 'dispatcher', 'operator'].includes(role)) throw new HTTPException(400, { message: 'Unknown role' })
    await db.prepare(`UPDATE users SET account_role = ?, ultima_admin = ? WHERE id = ?`).bind(role, bool(role === 'admin' || role === 'super_admin'), id).run()
  }
  if ('dispatcher_access_revoked' in b) await db.prepare(`UPDATE users SET dispatcher_access_revoked = ? WHERE id = ?`).bind(bool(b.dispatcher_access_revoked), id).run()
  if ('disabled' in b) {
    await db.batch([
      db.prepare(`UPDATE users SET disabled = ? WHERE id = ?`).bind(bool(b.disabled), id),
      ...(b.disabled ? [db.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(id)] : []),
    ])
  }
  return c.json({ ok: true })
})

admin.post('/users/invite', async (c) => {
  const { email, account_role } = await c.req.json<{ email: string; account_role: string }>()
  const addr = String(email ?? '').trim().toLowerCase()
  if (!addr.includes('@') || !['admin', 'super_admin', 'dispatcher'].includes(account_role)) throw new HTTPException(400, { message: 'Enter an email and a valid role' })
  const staff = bool(account_role !== 'dispatcher')
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, account_role, ultima_admin) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET account_role = excluded.account_role, ultima_admin = excluded.ultima_admin, dispatcher_access_revoked = 0, disabled = 0`,
  )
    .bind(uuid(), addr, account_role, staff)
    .run()
  return c.json(await sendSignInLink(c.env, addr, 'invite'))
})

// ---------------------------------------------------------------------------
// Document review
// ---------------------------------------------------------------------------
admin.get('/evidence', async (c) => {
  const tab = c.req.query('tab') ?? 'review'
  const company = c.req.query('company')
  const where = [`e.review_status <> 'draft'`]
  const args: unknown[] = []
  if (company) { where.push('e.company_id = ?'); args.push(company) }
  let order = 'e.created_at DESC'
  if (tab === 'review') { where.push(`e.review_status = 'in_review'`); order = 'e.submitted_at' }
  if (tab === 'expiring') { where.push(`e.review_status = 'approved' AND e.document_expiry_date IS NOT NULL AND e.document_expiry_date <= ?`); args.push(addDays(60).slice(0, 10)); order = 'e.document_expiry_date' }
  const { results } = await c.env.DB.prepare(
    `SELECT e.*, c.company_name FROM evidence_submissions e JOIN operator_companies c ON c.id = e.company_id WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 300`,
  ).bind(...args).all<Record<string, unknown>>()
  return c.json(results.map((e) => ({ ...e, required_for_work: Boolean(e.required_for_work) })))
})

admin.post('/evidence/:id/review', async (c) => {
  const { approve, reason } = await c.req.json<{ approve: boolean; reason?: string }>()
  if (!approve && !reason?.trim()) throw new HTTPException(400, { message: 'Give a reason for rejecting' })
  await c.env.DB.prepare(`UPDATE evidence_submissions SET review_status = ?, review_reason = ? WHERE id = ?`)
    .bind(approve ? 'approved' : 'rejected', approve ? null : reason!.trim(), c.req.param('id'))
    .run()
  return c.json({ ok: true })
})

admin.post('/evidence/:id/renewal', async (c) => {
  const u = requireStaff(c)
  return c.json(await requestRenewal(c.env, c.req.param('id'), u.id))
})

// ---------------------------------------------------------------------------
// Import from Bubble (super admins only). The browser drives the import one
// page at a time so each request stays well inside the Workers CPU limit.
// The Bubble token is sent with each request and never stored.
// ---------------------------------------------------------------------------
function requireSuperAdmin(c: Parameters<typeof requireStaff>[0]) {
  const u = requireStaff(c)
  if (u.account_role !== 'super_admin') throw new HTTPException(403, { message: 'Only super admins can import data' })
  return u
}

admin.get('/import/status', async (c) => {
  requireSuperAdmin(c)
  const db = c.env.DB
  const tables = ['operator_filters', 'dispatch_job_types', 'operator_companies', 'users', 'operator_memberships', 'evidence_submissions', 'operator_approvals', 'document_requests', 'dispatch_searches', 'callouts']
  const counts = await db.batch<{ n: number }>(tables.map((t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`)))
  const files = await db.prepare(
    `SELECT SUM(file_key IS NOT NULL) copied,
            SUM(file_key IS NULL AND legacy_file_url IS NOT NULL AND legacy_file_url NOT LIKE 'failed:%') waiting,
            SUM(legacy_file_url LIKE 'failed:%') failed
     FROM evidence_submissions`,
  ).first<{ copied: number | null; waiting: number | null; failed: number | null }>()
  return c.json({
    steps: IMPORT_STEPS,
    counts: Object.fromEntries(tables.map((t, i) => [t, counts[i].results[0]?.n ?? 0])),
    files: { copied: files?.copied ?? 0, waiting: files?.waiting ?? 0, failed: files?.failed ?? 0 },
  })
})

admin.post('/import/page', async (c) => {
  requireSuperAdmin(c)
  const b = await c.req.json<{ app?: string; version?: string; token?: string; step?: string; cursor?: number }>()
  const app = (b.app ?? '').trim()
  const token = (b.token ?? '').trim()
  const devUrl = c.env.DEV_LOGIN_LINKS === 'true' && /^https?:\/\//.test(app) // local testing against a mock Bubble
  if (!devUrl && !/^[a-z0-9-]+$/i.test(app)) throw new HTTPException(400, { message: 'Enter the Bubble app id, for example ultima-38065' })
  if (!token) throw new HTTPException(400, { message: 'Enter the Bubble API token' })
  if (!IMPORT_STEPS.includes(b.step as ImportStep)) throw new HTTPException(400, { message: 'Unknown import step' })
  const version = b.version === 'live' ? 'live' : 'version-test'
  try {
    return c.json(await importPage(c.env, { app, version, token }, b.step as ImportStep, Math.max(0, Number(b.cursor) || 0)))
  } catch (e) {
    if (e instanceof HTTPException) throw e
    throw new HTTPException(502, { message: e instanceof Error ? e.message : 'Import failed' })
  }
})

admin.post('/import/file', async (c) => {
  requireSuperAdmin(c)
  return c.json(await copyNextFile(c.env))
})

admin.post('/import/retry-files', async (c) => {
  requireSuperAdmin(c)
  const r = await c.env.DB.prepare(`UPDATE evidence_submissions SET legacy_file_url = substr(legacy_file_url, 8) WHERE legacy_file_url LIKE 'failed:%'`).run()
  return c.json({ reset: r.meta.changes })
})

export default admin
