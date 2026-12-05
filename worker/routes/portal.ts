import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { requireMember, type AppEnv } from '../auth'
import { now, uuid } from '../lib'

// The operator portal: a signed-in member's own company only.
const portal = new Hono<AppEnv>()

const MAX_UPLOAD = 15 * 1024 * 1024

portal.get('/company', async (c) => {
  const { membership } = requireMember(c)
  const row = await c.env.DB.prepare(
    `SELECT id, company_name, availability, available_until, duty_contact_name, duty_phone, duty_email, backup_phone, base_postcode,
            travel_radius_miles, profile_last_confirmed_at, operator_setup_step FROM operator_companies WHERE id = ?`,
  ).bind(membership.company_id).first()
  return c.json({ ...row, is_company_admin: membership.company_admin })
})

portal.patch('/company', async (c) => {
  const { membership } = requireMember(c)
  if (!membership.company_admin) throw new HTTPException(403, { message: 'Only your company admin can change these details' })
  const b = await c.req.json<Record<string, unknown>>()
  const allowed = ['availability', 'available_until', 'duty_contact_name', 'duty_phone', 'duty_email', 'backup_phone', 'base_postcode', 'travel_radius_miles', 'operator_setup_step']
  if (b.availability && !['available_for_callouts', 'unavailable', 'confirm_by_phone'].includes(String(b.availability))) throw new HTTPException(400, { message: 'Unknown availability' })
  const keys = allowed.filter((k) => k in b)
  const sets = [...keys.map((k) => `${k} = ?`), 'profile_last_confirmed_at = ?', 'updated_at = ?']
  await c.env.DB.prepare(`UPDATE operator_companies SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...keys.map((k) => (b[k] === '' ? null : b[k])), now(), now(), membership.company_id)
    .run()
  return c.json({ ok: true })
})

portal.get('/documents', async (c) => {
  const { membership } = requireMember(c)
  const db = c.env.DB
  const [docs, reqs] = await db.batch([
    db.prepare(`SELECT id, company_id, document_title, evidence_summary, file_key, file_name, legacy_file_url, document_expiry_date, required_for_work,
                review_status, review_reason, submitted_at, created_at FROM evidence_submissions WHERE company_id = ? ORDER BY created_at DESC`).bind(membership.company_id),
    db.prepare(`SELECT id, document_title, requested_job_type, created_at FROM document_requests
                WHERE company_id = ? AND submitted_at IS NULL AND cancelled_at IS NULL ORDER BY created_at`).bind(membership.company_id),
  ])
  return c.json({
    documents: (docs.results as Record<string, unknown>[]).map((d) => ({ ...d, required_for_work: Boolean(d.required_for_work) })),
    requests: reqs.results,
  })
})

portal.post('/documents', async (c) => {
  const { user, membership } = requireMember(c)
  const form = await c.req.formData()
  const file = form.get('file')
  const title = String(form.get('title') ?? '').trim()
  const requestId = String(form.get('request_id') ?? '') || null
  if (!(file instanceof File) || !title) throw new HTTPException(400, { message: 'Add a title and choose a file' })
  if (file.size > MAX_UPLOAD) throw new HTTPException(400, { message: 'That file is too large (15 MB maximum)' })

  const db = c.env.DB
  if (requestId) {
    const ok = await db.prepare(`SELECT 1 FROM document_requests WHERE id = ? AND company_id = ?`).bind(requestId, membership.company_id).first()
    if (!ok) throw new HTTPException(400, { message: 'Unknown document request' })
  }
  const id = uuid()
  const safeName = file.name.replace(/[^\w.-]+/g, '_').slice(-120)
  const key = `${membership.company_id}/${id}-${safeName}`
  await c.env.FILES.put(key, file.stream(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } })
  await db.batch([
    db.prepare(`INSERT INTO evidence_submissions (id, company_id, document_request_id, document_title, evidence_summary, file_key, file_name, document_expiry_date,
                required_for_work, review_status, submitted_at, submitted_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_review', ?, ?)`)
      .bind(id, membership.company_id, requestId, title, String(form.get('summary') ?? '') || null, key, file.name, String(form.get('expiry') ?? '') || null,
        requestId ? 1 : 0, now(), user.id),
    ...(requestId ? [db.prepare(`UPDATE document_requests SET submitted_at = ? WHERE id = ?`).bind(now(), requestId)] : []),
  ])
  return c.json({ id })
})

export default portal
