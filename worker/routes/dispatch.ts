import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { requireDispatch, type AppEnv } from '../auth'
import { driveMinutes, lookupPostcode, milesBetween, now, today, uuid } from '../lib'

const dispatch = new Hono<AppEnv>()

dispatch.use('*', async (c, next) => {
  requireDispatch(c)
  await next()
})

const rankOrder: Record<string, number> = { preferred: 0, good: 1, unrated: 2, needs_improvement: 3 }

interface CompanyRow {
  id: string; company_name: string; availability: string; available_until: string | null; duty_contact_name: string | null
  duty_phone: string | null; duty_email: string | null; backup_phone: string | null; base_postcode: string | null
  dispatch_postcode: string | null; dispatch_latitude: number; dispatch_longitude: number; travel_radius_miles: number | null
  rank: string; ranking_notes: string | null; service_restrictions: string | null; profile_last_confirmed_at: string | null
}

// Search operators near a postcode. Dispatchers get contact and dispatch fields only;
// rank, ranking notes and restrictions are for staff (mirrors Bubble's privacy rules).
dispatch.post('/search', async (c) => {
  const u = requireDispatch(c)
  const b = await c.req.json<{ postcode: string; radius_miles?: number; job_type_id?: string | null; filter_ids?: string[]; include_unavailable?: boolean }>()
  const origin = await lookupPostcode(b.postcode ?? '', c.env.POSTCODES_API_URL)
  if (!origin) throw new HTTPException(400, { message: `We couldn't find "${b.postcode}". Check the postcode and try again.` })
  const radius = Math.min(Math.max(Number(b.radius_miles) || 25, 1), 300)
  const db = c.env.DB

  // Bounding box first (cheap), exact distance after.
  const dLat = radius / 69
  const dLng = radius / (69 * Math.cos((origin.latitude * Math.PI) / 180))
  const [companies, links, approvals] = await db.batch([
    db.prepare(`SELECT id, company_name, availability, available_until, duty_contact_name, duty_phone, duty_email, backup_phone, base_postcode,
                dispatch_postcode, dispatch_latitude, dispatch_longitude, travel_radius_miles, rank, ranking_notes, service_restrictions, profile_last_confirmed_at
                FROM operator_companies WHERE archived = 0 AND dispatch_latitude BETWEEN ? AND ? AND dispatch_longitude BETWEEN ? AND ?`)
      .bind(origin.latitude - dLat, origin.latitude + dLat, origin.longitude - dLng, origin.longitude + dLng),
    db.prepare(`SELECT company_id, filter_id FROM company_filters`),
    db.prepare(`SELECT company_id, MAX(CASE WHEN no_end_date = 1 THEN '9999-12-31' ELSE valid_until END) AS valid_until
                FROM operator_approvals WHERE (? IS NULL OR job_type_id = ?) AND (no_end_date = 1 OR valid_until >= ?) GROUP BY company_id`)
      .bind(b.job_type_id ?? null, b.job_type_id ?? null, today()),
  ])
  const filtersBy = new Map<string, Set<string>>()
  for (const l of links.results as { company_id: string; filter_id: string }[]) {
    if (!filtersBy.has(l.company_id)) filtersBy.set(l.company_id, new Set())
    filtersBy.get(l.company_id)!.add(l.filter_id)
  }
  const approvedBy = new Map((approvals.results as { company_id: string; valid_until: string }[]).map((a) => [a.company_id, a.valid_until]))
  const wanted = b.filter_ids ?? []

  const rows = (companies.results as unknown as CompanyRow[])
    .map((r) => ({ ...r, distance_miles: Math.round(milesBetween(origin.latitude, origin.longitude, r.dispatch_latitude, r.dispatch_longitude) * 10) / 10 }))
    .filter((r) => r.distance_miles <= radius)
    .filter((r) => b.include_unavailable !== false || r.availability !== 'unavailable')
    .filter((r) => wanted.every((f) => filtersBy.get(r.id)?.has(f)))
    .map((r) => {
      const approvedUntil = approvedBy.get(r.id)
      return {
        id: r.id, company_name: r.company_name, availability: r.availability, available_until: r.available_until,
        duty_contact_name: r.duty_contact_name, duty_phone: r.duty_phone, duty_email: r.duty_email, backup_phone: r.backup_phone,
        base_postcode: r.base_postcode, dispatch_postcode: r.dispatch_postcode, dispatch_latitude: r.dispatch_latitude, dispatch_longitude: r.dispatch_longitude,
        travel_radius_miles: r.travel_radius_miles, distance_miles: r.distance_miles,
        within_operator_radius: r.travel_radius_miles == null || r.distance_miles <= r.travel_radius_miles,
        approved_for_job: Boolean(approvedUntil),
        approval_valid_until: approvedUntil && approvedUntil !== '9999-12-31' ? approvedUntil : null,
        rank: u.isStaff ? r.rank : null,
        ranking_notes: u.isStaff ? r.ranking_notes : null,
        service_restrictions: u.isStaff ? r.service_restrictions : null,
        profile_last_confirmed_at: r.profile_last_confirmed_at,
        filter_ids: [...(filtersBy.get(r.id) ?? [])],
        _rank: rankOrder[r.rank] ?? 2,
      }
    })
    .sort((a, b2) =>
      Number(b2.approved_for_job) - Number(a.approved_for_job) ||
      Number(b2.availability === 'available_for_callouts') - Number(a.availability === 'available_for_callouts') ||
      Number(a.availability === 'unavailable') - Number(b2.availability === 'unavailable') ||
      a._rank - b2._rank ||
      a.distance_miles - b2.distance_miles,
    )
    .map(({ _rank, ...r }) => (void _rank, r))

  const jobName = b.job_type_id
    ? ((await db.prepare(`SELECT name FROM dispatch_job_types WHERE id = ?`).bind(b.job_type_id).first<{ name: string }>())?.name ?? 'Job type')
    : 'Any approved job type'
  const searchId = uuid()
  await db.prepare(`INSERT INTO dispatch_searches (id, postcode, postcode_district, latitude, longitude, radius_miles, job_type_searched, coverage_label, approved_matches, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(searchId, origin.postcode, origin.outcode, origin.latitude, origin.longitude, radius, jobName, `${origin.outcode} · ${jobName}`, rows.filter((r) => r.approved_for_job).length, u.id)
    .run()

  return c.json({ search_id: searchId, origin, results: rows })
})

dispatch.post('/drive-times', async (c) => {
  const { job, operators } = await c.req.json<{ job: { lat: number; lng: number }; operators: { id: string; lat: number; lng: number }[] }>()
  return c.json({ minutes: await driveMinutes(c.env, job, operators ?? []) })
})

dispatch.post('/searches/:id/outcome', async (c) => {
  const { company_id, outcome } = await c.req.json<{ company_id: string; outcome: string }>()
  if (!['no_answer', 'unavailable'].includes(outcome)) throw new HTTPException(400, { message: 'Unknown outcome' })
  await c.env.DB.prepare(`INSERT OR IGNORE INTO dispatch_search_outcomes (search_id, company_id, outcome) VALUES (?, ?, ?)`).bind(c.req.param('id'), company_id, outcome).run()
  return c.json({ ok: true })
})

dispatch.post('/searches/:id/accept', async (c) => {
  const { company_id } = await c.req.json<{ company_id: string }>()
  const s = await c.env.DB.prepare(`SELECT created_at FROM dispatch_searches WHERE id = ?`).bind(c.req.param('id')).first<{ created_at: string }>()
  if (!s) throw new HTTPException(404, { message: 'Search not found' })
  const minutes = Math.round((Date.now() - Date.parse(s.created_at)) / 6000) / 10
  await c.env.DB.prepare(`UPDATE dispatch_searches SET accepted_company_id = ?, phone_outcome = 'Accepted', phone_outcome_at = ?, minutes_to_acceptance = ? WHERE id = ?`)
    .bind(company_id, now(), minutes, c.req.param('id'))
    .run()
  return c.json({ ok: true })
})

dispatch.post('/searches/:id/close', async (c) => {
  await c.env.DB.prepare(`UPDATE dispatch_searches SET phone_outcome = 'Closed without cover', phone_outcome_at = ? WHERE id = ?`).bind(now(), c.req.param('id')).run()
  return c.json({ ok: true })
})

// Approvals and document status for one operator (the "Checks" popup).
dispatch.get('/operators/:id/checks', async (c) => {
  const db = c.env.DB
  const [a, e] = await db.batch([
    db.prepare(`SELECT j.name AS job_type, a.valid_until, a.no_end_date FROM operator_approvals a JOIN dispatch_job_types j ON j.id = a.job_type_id WHERE a.company_id = ? ORDER BY j.name`).bind(c.req.param('id')),
    db.prepare(`SELECT document_title AS title, review_status AS status, document_expiry_date AS expires, required_for_work FROM evidence_submissions
                WHERE company_id = ? AND review_status <> 'draft' ORDER BY document_expiry_date`).bind(c.req.param('id')),
  ])
  return c.json({
    approvals: (a.results as Record<string, unknown>[]).map((r) => ({ ...r, no_end_date: Boolean(r.no_end_date) })),
    evidence: (e.results as Record<string, unknown>[]).map((r) => ({ ...r, required_for_work: Boolean(r.required_for_work) })),
  })
})

// ---------------------------------------------------------------------------
// Callouts
// ---------------------------------------------------------------------------
dispatch.get('/callouts', async (c) => {
  const status = c.req.query('status')
  const { results } = await c.env.DB.prepare(
    `SELECT co.*, j.name AS job_type_name, oc.company_name AS assigned_company_name, oc.duty_phone AS assigned_company_phone
     FROM callouts co LEFT JOIN dispatch_job_types j ON j.id = co.job_type_id LEFT JOIN operator_companies oc ON oc.id = co.assigned_company_id
     WHERE (? IS NULL OR co.status = ?) ORDER BY co.created_at DESC LIMIT 200`,
  ).bind(status || null, status || null).all()
  return c.json(results)
})

dispatch.post('/callouts', async (c) => {
  const u = requireDispatch(c)
  const b = await c.req.json<{ job_reference?: string; job_postcode: string; job_type_id?: string | null; assigned_company_id?: string | null }>()
  const p = await lookupPostcode(b.job_postcode ?? '', c.env.POSTCODES_API_URL)
  if (!p) throw new HTTPException(400, { message: `We couldn't find "${b.job_postcode}".` })
  const assigned = Boolean(b.assigned_company_id)
  await c.env.DB.prepare(
    `INSERT INTO callouts (id, job_reference, job_postcode, latitude, longitude, job_type_id, status, assigned_company_id, assigned_at, assigned_by, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(uuid(), b.job_reference || null, p.postcode, p.latitude, p.longitude, b.job_type_id || null, assigned ? 'assigned' : 'awaiting_assignment',
      b.assigned_company_id || null, assigned ? now() : null, assigned ? u.id : null, u.id)
    .run()
  return c.json({ ok: true })
})

dispatch.post('/callouts/:id/escalate', async (c) => {
  const u = requireDispatch(c)
  const { note } = await c.req.json<{ note: string }>()
  await c.env.DB.prepare(`UPDATE callouts SET status = 'escalated', escalated_at = ?, escalated_by = ?, escalation_note = ? WHERE id = ?`).bind(now(), u.id, note || null, c.req.param('id')).run()
  return c.json({ ok: true })
})

export default dispatch
