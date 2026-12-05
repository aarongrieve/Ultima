// Import from Bubble, run on Cloudflare one page (up to 100 records) per request so each call stays small.
// Safe to re-run: rows are upserted on their Bubble id. Nothing in Bubble is changed.
import type { Env } from './lib'
import { uuid } from './lib'

export const IMPORT_STEPS = [
  'operator_filter',
  'dispatch_job_type',
  'operator_company',
  'user',
  'operator_membership',
  'evidence_submission',
  'operator_approval',
  'document_request',
  'dispatch_search',
  'callout',
] as const
export type ImportStep = (typeof IMPORT_STEPS)[number]

export interface BubbleSource {
  app: string
  version: string // "version-test" or "live"
  token: string
}

type Rec = Record<string, unknown> & { _id: string }
type V = string | number | null

const str = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v))
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null)
const flag = (v: unknown) => (v ? 1 : 0)
const slug = (v: unknown) => (v ? String(v).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') : null)
const oneOf = (allowed: string[], fallback: string | null = null) => (v: unknown) => {
  const s = slug(v)
  return s && allowed.includes(s) ? s : fallback
}
const availability = oneOf(['available_for_callouts', 'unavailable', 'confirm_by_phone'], 'confirm_by_phone')
const rank = oneOf(['unrated', 'preferred', 'good', 'needs_improvement'], 'unrated')
const role = oneOf(['super_admin', 'admin', 'dispatcher', 'operator'])
const calloutStatus = oneOf(['awaiting_assignment', 'assigned', 'escalated'], 'awaiting_assignment')
function reviewStatus(v: unknown) {
  const s = slug(v)
  if (s && ['draft', 'in_review', 'approved', 'rejected', 'superseded'].includes(s)) return s
  if (s === 'submitted' || s === 'pending') return 'in_review'
  if (s === 'accepted' || s === 'verified') return 'approved'
  return 'draft'
}
const fileUrl = (v: unknown) => {
  const s = str(v)
  return s ? (s.startsWith('//') ? `https:${s}` : s) : null
}

/** A value that is the id of another row, found by its Bubble id. */
class Ref {
  constructor(public table: string, public bubbleId: string | null) {}
}
class JobTypeByName {
  constructor(public name: string | null) {}
}
type Val = V | Ref | JobTypeByName

function valueSql(v: Val): { sql: string; args: V[] } {
  if (v instanceof Ref) return v.bubbleId ? { sql: `(SELECT id FROM ${v.table} WHERE bubble_id = ?)`, args: [v.bubbleId] } : { sql: 'NULL', args: [] }
  if (v instanceof JobTypeByName) return v.name ? { sql: `(SELECT id FROM dispatch_job_types WHERE name = ? COLLATE NOCASE)`, args: [v.name.trim()] } : { sql: 'NULL', args: [] }
  return { sql: '?', args: [v] }
}

function upsert(db: D1Database, table: string, row: Record<string, Val>, conflict = 'bubble_id') {
  if (row.created_at == null) delete row.created_at
  const cols = Object.keys(row)
  const parts = cols.map((c) => valueSql(row[c]))
  const updates = cols.filter((c) => c !== 'id' && c !== 'created_at' && c !== conflict)
  return db
    .prepare(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${parts.map((p) => p.sql).join(', ')})` +
        (updates.length ? ` ON CONFLICT(${conflict}) DO UPDATE SET ${updates.map((c) => `${c} = excluded.${c}`).join(', ')}` : ` ON CONFLICT(${conflict}) DO NOTHING`),
    )
    .bind(...parts.flatMap((p) => p.args))
}

/** Links that point "forwards" (to rows imported in a later step) are resolved when that step runs. */
function deferredLink(db: D1Database, sql: string, ...args: V[]) {
  return db.prepare(sql).bind(...args)
}

function statements(db: D1Database, step: ImportStep, r: Rec): D1PreparedStatement[] {
  const ref = (table: string, v: unknown) => new Ref(table, str(v))
  switch (step) {
    case 'operator_filter':
      return [upsert(db, 'operator_filters', { id: uuid(), bubble_id: r._id, name: str(r['Name']) ?? str(r['Name key']) ?? 'Unnamed', category: str(r['Category']) ?? 'Services', archived: flag(r['Archived']) })]
    case 'dispatch_job_type': {
      const name = str(r['Name']) ?? str(r['Name key'])
      if (!name) return []
      return [db.prepare(`INSERT INTO dispatch_job_types (id, name, bubble_id) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET bubble_id = excluded.bubble_id`).bind(uuid(), name, r._id)]
    }
    case 'operator_company': {
      const out = [
        upsert(db, 'operator_companies', {
          id: uuid(), bubble_id: r._id,
          company_name: str(r['Company name']) ?? 'Unnamed company',
          archived: flag(r['Archived']), availability: availability(r['Availability']), available_until: day(r['Available until']),
          rank: rank(r['Rank']), ranking_notes: str(r['Ranking notes']),
          duty_contact_name: str(r['Duty contact name']), duty_phone: str(r['Duty phone']), duty_email: str(r['Duty email']), backup_phone: str(r['Backup phone']),
          website: str(r['Website']), postal_address: str(r['Postal address']), base_postcode: str(r['Base postcode']),
          dispatch_postcode: str(r['Dispatch postcode confirmed']), dispatch_latitude: num(r['Dispatch latitude']), dispatch_longitude: num(r['Dispatch longitude']),
          travel_radius_miles: num(r['Travel radius miles']), service_restrictions: str(r['Service restrictions']),
          company_registration_number: str(r['Company registration number']), vat_number: str(r['VAT number']), waste_carrier_licence_number: str(r['Waste carrier licence number']),
          membership_due_date: day(r['Membership due date']), profile_last_confirmed_at: str(r['Profile last confirmed']), operator_setup_step: num(r['Operator setup step']) ?? 0,
          legacy_admin_notes: str(r['Legacy admin notes']), legacy_import_reference: str(r['Legacy import reference']),
          legacy_insurance_expiry: day(r['Legacy insurance expiry']), legacy_insurance_type: str(r['Legacy insurance type']),
          legacy_member_numbers: JSON.stringify(r['Legacy member numbers'] ?? []), legacy_training_attendance: str(r['Legacy training attendance']),
          legacy_waste_carrier_licence_expiry: day(r['Legacy waste carrier licence expiry']), standardised_imported_notes: str(r['Standardised imported notes']),
          oxford_demo_record: flag(r['Oxford demo record']), created_at: str(r['Created Date']),
        }),
      ]
      for (const [field, link] of [['Operator filters', 'service'], ['Equipped for', 'equipped_for'], ['Experienced in', 'experienced_in']] as const)
        for (const fb of (r[field] as string[] | undefined) ?? [])
          out.push(db.prepare(
            `INSERT OR IGNORE INTO company_filters (company_id, filter_id, link)
             SELECT c.id, f.id, ? FROM operator_companies c, operator_filters f WHERE c.bubble_id = ? AND f.bubble_id = ?`,
          ).bind(link, r._id, fb))
      return out
    }
    case 'user': {
      const auth = r.authentication as { email?: { email?: string } } | undefined
      const email = (auth?.email?.email ?? str(r.email) ?? '').toLowerCase()
      if (!email) return []
      return [
        db.prepare(
          `INSERT INTO users (id, email, account_role, ultima_admin, dispatcher_access_revoked, bubble_id) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET
             account_role = CASE WHEN users.account_role = 'super_admin' THEN users.account_role ELSE excluded.account_role END,
             ultima_admin = MAX(users.ultima_admin, excluded.ultima_admin),
             dispatcher_access_revoked = excluded.dispatcher_access_revoked, bubble_id = excluded.bubble_id`,
        ).bind(uuid(), email, role(r['Account role']), flag(r['Ultima admin']), flag(r['Dispatcher access revoked']), r._id),
        // Memberships come later; remember which one is current.
        ...(r['Current membership']
          ? [deferredLink(db, `INSERT OR REPLACE INTO import_links (kind, from_bubble, to_bubble) VALUES ('user_current_membership', ?, ?)`, r._id, String(r['Current membership']))]
          : []),
      ]
    }
    case 'operator_membership':
      return [
        upsert(db, 'operator_memberships', {
          id: uuid(), bubble_id: r._id, company_id: ref('operator_companies', r['Company']), member_id: ref('users', r['Member']),
          invitation_email: str(r['Invitation email'])?.toLowerCase() ?? null, invitation_sent_at: str(r['Invitation sent at']),
          invitation_accepted_at: str(r['Invitation accepted at']), active: r['Active'] === false ? 0 : 1, company_admin: flag(r['Company admin']),
        }),
        db.prepare(`UPDATE users SET current_membership_id = (SELECT id FROM operator_memberships WHERE bubble_id = ?)
                    WHERE bubble_id IN (SELECT from_bubble FROM import_links WHERE kind = 'user_current_membership' AND to_bubble = ?)`).bind(r._id, r._id),
        db.prepare(`UPDATE operator_companies SET portal_invitation_id = (SELECT id FROM operator_memberships WHERE bubble_id = ?)
                    WHERE id = (SELECT company_id FROM operator_memberships WHERE bubble_id = ?) AND portal_invitation_id IS NULL`).bind(r._id, r._id),
      ]
    case 'evidence_submission': {
      const url = fileUrl(r['Document'])
      return [
        upsert(db, 'evidence_submissions', {
          id: uuid(), bubble_id: r._id, company_id: ref('operator_companies', r['Company']),
          document_title: str(r['Document title']), evidence_summary: str(r['Evidence summary']),
          legacy_file_url: url, file_name: url ? decodeURIComponent(url.split('/').pop() ?? 'document') : null,
          document_expiry_date: day(r['Document expiry date']), required_for_work: flag(r['Required for work']),
          review_status: reviewStatus(r['Review status']), review_reason: str(r['Review reason']), submitted_at: str(r['Submitted at']),
          submitted_by: ref('users', r['Submitted by']), oxford_demo_record: flag(r['Oxford demo record']), created_at: str(r['Created Date']),
        }),
        ...(r['Document request']
          ? [deferredLink(db, `INSERT OR REPLACE INTO import_links (kind, from_bubble, to_bubble) VALUES ('evidence_request', ?, ?)`, r._id, String(r['Document request']))]
          : []),
      ]
    }
    case 'operator_approval': {
      const jt = r['Dispatch job type'] ? ref('dispatch_job_types', r['Dispatch job type']) : new JobTypeByName(str(r['Job type']))
      return [
        upsert(db, 'operator_approvals', {
          id: uuid(), bubble_id: r._id, company_id: ref('operator_companies', r['Operator company']), job_type_id: jt,
          valid_until: day(r['Valid until']), no_end_date: flag(r['No end date']), reviewed_by: ref('users', r['Reviewed by']),
          reviewed_evidence_id: ref('evidence_submissions', r['Reviewed evidence']), oxford_demo_record: flag(r['Oxford demo record']),
        }),
      ]
    }
    case 'document_request':
      return [
        upsert(db, 'document_requests', {
          id: uuid(), bubble_id: r._id, company_id: ref('operator_companies', r['Company']),
          approval_id: ref('operator_approvals', r['Approval']), replacement_for_id: ref('evidence_submissions', r['Replacement for']),
          document_title: str(r['Document title']) ?? 'Document', requested_job_type: str(r['Requested job type']), request_key: str(r['Request key']) ?? `bubble:${r._id}`,
          emailed_at: str(r['Emailed at']), email_attempt_started_at: str(r['Email attempt started']), submitted_at: str(r['Submitted at']),
          cancelled_at: str(r['Cancelled at']), created_by: ref('users', r['Created By']),
        }),
        db.prepare(`UPDATE evidence_submissions SET document_request_id = (SELECT id FROM document_requests WHERE bubble_id = ?)
                    WHERE bubble_id IN (SELECT from_bubble FROM import_links WHERE kind = 'evidence_request' AND to_bubble = ?)`).bind(r._id, r._id),
      ]
    case 'dispatch_search': {
      const out = [
        upsert(db, 'dispatch_searches', {
          id: uuid(), bubble_id: r._id, postcode_district: str(r['Postcode district']), radius_miles: num(r['Radius miles']),
          job_type_searched: str(r['Job type searched']), coverage_label: str(r['Coverage label']), approved_matches: num(r['Approved matches']),
          accepted_company_id: ref('operator_companies', r['Accepted operator']), phone_outcome: str(r['Phone outcome']), phone_outcome_at: str(r['Phone outcome at']),
          minutes_to_acceptance: num(r['Minutes to acceptance']), created_by: ref('users', r['Created By']), created_at: str(r['Created Date']),
        }),
      ]
      for (const [field, outcome] of [['No answer operators', 'no_answer'], ['Unavailable operators', 'unavailable']] as const)
        for (const cb of (r[field] as string[] | undefined) ?? [])
          out.push(db.prepare(
            `INSERT OR IGNORE INTO dispatch_search_outcomes (search_id, company_id, outcome)
             SELECT s.id, c.id, ? FROM dispatch_searches s, operator_companies c WHERE s.bubble_id = ? AND c.bubble_id = ?`,
          ).bind(outcome, r._id, cb))
      return out
    }
    case 'callout':
      return [
        upsert(db, 'callouts', {
          id: uuid(), bubble_id: r._id, job_reference: str(r['Job reference']), job_postcode: str(r['Job postcode']),
          latitude: num(r['Postcode latitude']), longitude: num(r['Postcode longitude']), job_type_id: new JobTypeByName(str(r['Job type'])),
          status: calloutStatus(r['Status']), assigned_company_id: ref('operator_companies', r['Assigned operator']), assigned_at: str(r['Assigned at']),
          assigned_by: ref('users', r['Assigned by']), escalated_at: str(r['Escalated at']), escalated_by: ref('users', r['Escalated by']),
          escalation_note: str(r['Escalation note']), created_by: ref('users', r['Created By']), created_at: str(r['Created Date']),
        }),
      ]
  }
}

function bubbleUrl(src: BubbleSource, path: string) {
  const base = /^https?:\/\//.test(src.app) ? src.app.replace(/\/$/, '') : `https://${src.app}.bubbleapps.io`
  return `${base}${src.version === 'live' ? '' : `/${src.version}`}/api/1.1/${path}`
}

/** Import one page of one Bubble data type. */
export async function importPage(env: Env, src: BubbleSource, step: ImportStep, cursor: number) {
  const res = await fetch(bubbleUrl(src, `obj/${step}?limit=100&cursor=${cursor}`), { headers: { Authorization: `Bearer ${src.token}` } })
  if (res.status === 401 || res.status === 403) throw new Error('Bubble refused the API token. Check it in Bubble: Settings → API.')
  if (res.status === 404) throw new Error(`Bubble has no Data API for "${step}". In Bubble: Settings → API, tick Enable Data API and every data type.`)
  if (!res.ok) throw new Error(`Bubble returned ${res.status} for ${step}`)
  const { response } = (await res.json()) as { response: { results: Rec[]; remaining: number } }
  const stmts = response.results.flatMap((r) => statements(env.DB, step, r))
  if (stmts.length) await env.DB.batch([env.DB.prepare('PRAGMA defer_foreign_keys = ON'), ...stmts])
  const next = cursor + response.results.length
  return { step, imported: response.results.length, remaining: response.remaining, nextCursor: response.remaining > 0 ? next : null }
}

/** Copy one document from Bubble's file CDN into R2. Returns false when there was nothing to copy. */
export async function copyNextFile(env: Env) {
  const ev = await env.DB.prepare(
    `SELECT id, company_id, legacy_file_url, file_name FROM evidence_submissions
     WHERE file_key IS NULL AND legacy_file_url IS NOT NULL AND legacy_file_url NOT LIKE 'failed:%' LIMIT 1`,
  ).first<{ id: string; company_id: string; legacy_file_url: string; file_name: string | null }>()
  if (!ev) return { done: true }
  const res = await fetch(ev.legacy_file_url).catch(() => null)
  if (!res || !res.ok || !res.body) {
    await env.DB.prepare(`UPDATE evidence_submissions SET legacy_file_url = 'failed:' || legacy_file_url WHERE id = ?`).bind(ev.id).run()
    return { done: false, copied: false, file: ev.file_name }
  }
  const key = `${ev.company_id}/${ev.id}-${(ev.file_name ?? 'document').replace(/[^\w.-]+/g, '_').slice(-120)}`
  await env.FILES.put(key, await res.arrayBuffer(), { httpMetadata: { contentType: res.headers.get('content-type') ?? 'application/octet-stream' } })
  await env.DB.prepare(`UPDATE evidence_submissions SET file_key = ? WHERE id = ?`).bind(key, ev.id).run()
  return { done: false, copied: true, file: ev.file_name }
}
