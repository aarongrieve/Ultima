#!/usr/bin/env node
// Copy Ultima's data from Bubble into Cloudflare D1 (and document files into R2).
// Safe to re-run: every row is upserted on its Bubble id.
//
//   BUBBLE_API_TOKEN=... node scripts/import-from-bubble.mjs            # writes exports/import.sql and loads it into the live D1
//   BUBBLE_API_TOKEN=... node scripts/import-from-bubble.mjs --local    # loads into the local dev database instead
//   add --dry-run to only write exports/import.sql, --skip-files to leave document files on Bubble's CDN
//
// Optional: BUBBLE_APP (default ultima-38065), BUBBLE_VERSION (default version-test; use "live" once Bubble is deployed).

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const APP = process.env.BUBBLE_APP ?? 'ultima-38065'
const VERSION = process.env.BUBBLE_VERSION ?? 'version-test'
const TOKEN = process.env.BUBBLE_API_TOKEN
const BASE = process.env.BUBBLE_BASE_URL ?? `https://${APP}.bubbleapps.io`
const LOCAL = process.argv.includes('--local')
const DRY = process.argv.includes('--dry-run')
const SKIP_FILES = process.argv.includes('--skip-files')
const DB_NAME = 'ultima'
const BUCKET = 'ultima-files'
if (!TOKEN) throw new Error('Set BUBBLE_API_TOKEN (Bubble: Settings > API > generate a token)')

const where = LOCAL ? '--local' : '--remote'
const wrangler = (...args) => execFileSync('npx', ['wrangler', ...args], { stdio: ['ignore', 'pipe', 'inherit'] }).toString()

// ---------------------------------------------------------------------------
async function fetchAll(type) {
  const prefix = VERSION === 'live' ? '' : `/${VERSION}`
  const out = []
  let cursor = 0
  for (;;) {
    const res = await fetch(`${BASE}${prefix}/api/1.1/obj/${type}?limit=100&cursor=${cursor}`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    if (!res.ok) throw new Error(`Bubble ${type}: ${res.status} ${await res.text()}\nIs "${type}" ticked under Settings > API > Data API in Bubble?`)
    const { response } = await res.json()
    out.push(...response.results)
    if (!response.remaining) break
    cursor += response.results.length
  }
  console.log(`  ${type}: ${out.length}`)
  return out
}

// SQL helpers -----------------------------------------------------------------
const lit = (v) => {
  if (v === null || v === undefined || v === '') return 'NULL'
  if (typeof v === 'boolean') return v ? '1' : '0'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'object' && v.sql) return v.sql
  return `'${String(v).replace(/'/g, "''")}'`
}
/** Reference another table's row by its Bubble id. */
const ref = (table, bubbleId) => (bubbleId ? { sql: `(SELECT id FROM ${table} WHERE bubble_id = ${lit(bubbleId)})` } : null)
const sql = []
function upsert(table, row, conflict = 'bubble_id', keepOnUpdate = ['id', 'created_at']) {
  if (row.created_at == null) delete row.created_at // let the database default apply
  const cols = Object.keys(row)
  const updates = cols.filter((c) => !keepOnUpdate.includes(c) && c !== conflict)
  sql.push(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => lit(row[c])).join(', ')})` +
      (updates.length ? ` ON CONFLICT(${conflict}) DO UPDATE SET ${updates.map((c) => `${c} = excluded.${c}`).join(', ')};` : ` ON CONFLICT(${conflict}) DO NOTHING;`),
  )
}

const slug = (s) => (s ? String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') : null)
const day = (s) => (s ? String(s).slice(0, 10) : null)
const oneOf = (allowed, fallback = null) => (v) => (allowed.includes(slug(v)) ? slug(v) : fallback)
const availability = oneOf(['available_for_callouts', 'unavailable', 'confirm_by_phone'], 'confirm_by_phone')
const rank = oneOf(['unrated', 'preferred', 'good', 'needs_improvement'], 'unrated')
const role = oneOf(['super_admin', 'admin', 'dispatcher', 'operator'])
const calloutStatus = oneOf(['awaiting_assignment', 'assigned', 'escalated'], 'awaiting_assignment')
const reviewStatus = (v) => {
  const s = slug(v)
  if (['draft', 'in_review', 'approved', 'rejected', 'superseded'].includes(s)) return s
  if (['submitted', 'pending'].includes(s)) return 'in_review'
  if (['accepted', 'verified'].includes(s)) return 'approved'
  return 'draft'
}
const jobTypeRef = (text, bubbleRef) =>
  bubbleRef ? ref('dispatch_job_types', bubbleRef) : text ? { sql: `(SELECT id FROM dispatch_job_types WHERE name = ${lit(String(text).trim())} COLLATE NOCASE)` } : null

// ---------------------------------------------------------------------------
console.log(`Reading from ${BASE} (${VERSION})`)
const [filters, jobTypes, companies, users, memberships, evidence, approvals, requests, searches, callouts] = await Promise.all(
  ['operator_filter', 'dispatch_job_type', 'operator_company', 'user', 'operator_membership', 'evidence_submission', 'operator_approval', 'document_request', 'dispatch_search', 'callout'].map(fetchAll),
)

sql.push('PRAGMA defer_foreign_keys = ON;')

for (const f of filters)
  upsert('operator_filters', { id: randomUUID(), bubble_id: f._id, name: f['Name'] ?? f['Name key'] ?? 'Unnamed', category: f['Category'] ?? 'Services', archived: Boolean(f['Archived']) })

for (const j of jobTypes) {
  const name = j['Name'] ?? j['Name key']
  if (!name) continue
  // Job types are unique by name; attach the Bubble id to the existing row if there is one.
  sql.push(`INSERT INTO dispatch_job_types (id, name, bubble_id) VALUES (${lit(randomUUID())}, ${lit(name)}, ${lit(j._id)}) ON CONFLICT(name) DO UPDATE SET bubble_id = excluded.bubble_id;`)
}

for (const c of companies)
  upsert('operator_companies', {
    id: randomUUID(), bubble_id: c._id,
    company_name: c['Company name'] ?? 'Unnamed company',
    archived: Boolean(c['Archived']),
    availability: availability(c['Availability']),
    available_until: day(c['Available until']),
    rank: rank(c['Rank']),
    ranking_notes: c['Ranking notes'],
    duty_contact_name: c['Duty contact name'], duty_phone: c['Duty phone'], duty_email: c['Duty email'], backup_phone: c['Backup phone'],
    website: c['Website'], postal_address: c['Postal address'], base_postcode: c['Base postcode'],
    dispatch_postcode: c['Dispatch postcode confirmed'], dispatch_latitude: c['Dispatch latitude'], dispatch_longitude: c['Dispatch longitude'],
    travel_radius_miles: c['Travel radius miles'], service_restrictions: c['Service restrictions'],
    company_registration_number: c['Company registration number'], vat_number: c['VAT number'], waste_carrier_licence_number: c['Waste carrier licence number'],
    membership_due_date: day(c['Membership due date']), profile_last_confirmed_at: c['Profile last confirmed'],
    operator_setup_step: c['Operator setup step'] ?? 0,
    legacy_admin_notes: c['Legacy admin notes'], legacy_import_reference: c['Legacy import reference'],
    legacy_insurance_expiry: day(c['Legacy insurance expiry']), legacy_insurance_type: c['Legacy insurance type'],
    legacy_member_numbers: JSON.stringify(c['Legacy member numbers'] ?? []),
    legacy_training_attendance: c['Legacy training attendance'],
    legacy_waste_carrier_licence_expiry: day(c['Legacy waste carrier licence expiry']),
    standardised_imported_notes: c['Standardised imported notes'],
    oxford_demo_record: Boolean(c['Oxford demo record']),
    created_at: c['Created Date'],
  })

for (const c of companies)
  for (const [field, link] of [['Operator filters', 'service'], ['Equipped for', 'equipped_for'], ['Experienced in', 'experienced_in']])
    for (const fb of c[field] ?? [])
      sql.push(`INSERT OR IGNORE INTO company_filters (company_id, filter_id, link) SELECT ${ref('operator_companies', c._id).sql}, ${ref('operator_filters', fb).sql}, '${link}' WHERE ${ref('operator_filters', fb).sql} IS NOT NULL;`)

// Users: no passwords to bring across; everyone signs in with an emailed link.
for (const u of users) {
  const email = (u.authentication?.email?.email ?? u.email ?? '').toLowerCase()
  if (!email) continue
  sql.push(
    `INSERT INTO users (id, email, account_role, ultima_admin, dispatcher_access_revoked, bubble_id) VALUES (${[randomUUID(), email, role(u['Account role']), Boolean(u['Ultima admin']), Boolean(u['Dispatcher access revoked']), u._id].map(lit).join(', ')})` +
      ` ON CONFLICT(email) DO UPDATE SET account_role = excluded.account_role, ultima_admin = excluded.ultima_admin, dispatcher_access_revoked = excluded.dispatcher_access_revoked, bubble_id = excluded.bubble_id;`,
  )
}

for (const m of memberships)
  upsert('operator_memberships', {
    id: randomUUID(), bubble_id: m._id,
    company_id: ref('operator_companies', m['Company']), member_id: ref('users', m['Member']),
    invitation_email: m['Invitation email']?.toLowerCase(), invitation_sent_at: m['Invitation sent at'], invitation_accepted_at: m['Invitation accepted at'],
    active: m['Active'] !== false, company_admin: Boolean(m['Company admin']),
  })
for (const u of users) if (u['Current membership']) sql.push(`UPDATE users SET current_membership_id = ${ref('operator_memberships', u['Current membership']).sql} WHERE bubble_id = ${lit(u._id)};`)
for (const c of companies) if (c['Portal invitation']) sql.push(`UPDATE operator_companies SET portal_invitation_id = ${ref('operator_memberships', c['Portal invitation']).sql} WHERE bubble_id = ${lit(c._id)};`)

// Evidence and files
const tmp = join('exports', 'files')
mkdirSync(tmp, { recursive: true })
let uploaded = 0
for (const e of evidence) {
  const url = e['Document'] ? (String(e['Document']).startsWith('//') ? `${process.env.BUBBLE_FILE_SCHEME ?? 'https:'}${e['Document']}` : e['Document']) : null
  let file_key = null
  let file_name = null
  if (url) {
    file_name = decodeURIComponent(url.split('/').pop() ?? 'document')
    if (!SKIP_FILES && !DRY) {
      const res = await fetch(url)
      if (res.ok) {
        file_key = `bubble/${e._id}-${file_name.replace(/[^\w.-]+/g, '_')}`
        const local = join(tmp, file_key.replace(/\//g, '_'))
        writeFileSync(local, Buffer.from(await res.arrayBuffer()))
        wrangler('r2', 'object', 'put', `${BUCKET}/${file_key}`, '--file', local, '--content-type', res.headers.get('content-type') ?? 'application/octet-stream', where)
        uploaded++
      } else console.warn(`  could not download ${url} (${res.status})`)
    }
  }
  upsert('evidence_submissions', {
    id: randomUUID(), bubble_id: e._id, company_id: ref('operator_companies', e['Company']),
    document_title: e['Document title'], evidence_summary: e['Evidence summary'], file_key, file_name, legacy_file_url: url,
    document_expiry_date: day(e['Document expiry date']), required_for_work: Boolean(e['Required for work']),
    review_status: reviewStatus(e['Review status']), review_reason: e['Review reason'], submitted_at: e['Submitted at'],
    submitted_by: ref('users', e['Submitted by']), oxford_demo_record: Boolean(e['Oxford demo record']), created_at: e['Created Date'],
  })
}

for (const a of approvals) {
  const jt = jobTypeRef(a['Job type'], a['Dispatch job type'])
  if (!jt) continue
  upsert('operator_approvals', {
    id: randomUUID(), bubble_id: a._id, company_id: ref('operator_companies', a['Operator company']), job_type_id: jt,
    valid_until: day(a['Valid until']), no_end_date: Boolean(a['No end date']), reviewed_by: ref('users', a['Reviewed by']),
    reviewed_evidence_id: ref('evidence_submissions', a['Reviewed evidence']), oxford_demo_record: Boolean(a['Oxford demo record']),
  })
}

for (const r of requests)
  upsert('document_requests', {
    id: randomUUID(), bubble_id: r._id, company_id: ref('operator_companies', r['Company']),
    approval_id: ref('operator_approvals', r['Approval']), replacement_for_id: ref('evidence_submissions', r['Replacement for']),
    document_title: r['Document title'] ?? 'Document', requested_job_type: r['Requested job type'], request_key: r['Request key'] ?? `bubble:${r._id}`,
    emailed_at: r['Emailed at'], email_attempt_started_at: r['Email attempt started'], submitted_at: r['Submitted at'], cancelled_at: r['Cancelled at'],
    created_by: ref('users', r['Created By']),
  })
for (const e of evidence) if (e['Document request']) sql.push(`UPDATE evidence_submissions SET document_request_id = ${ref('document_requests', e['Document request']).sql} WHERE bubble_id = ${lit(e._id)};`)

for (const s of searches) {
  upsert('dispatch_searches', {
    id: randomUUID(), bubble_id: s._id, postcode_district: s['Postcode district'], radius_miles: s['Radius miles'],
    job_type_searched: s['Job type searched'], coverage_label: s['Coverage label'], approved_matches: s['Approved matches'],
    accepted_company_id: ref('operator_companies', s['Accepted operator']), phone_outcome: s['Phone outcome'], phone_outcome_at: s['Phone outcome at'],
    minutes_to_acceptance: s['Minutes to acceptance'], created_by: ref('users', s['Created By']), created_at: s['Created Date'],
  })
  for (const [field, outcome] of [['No answer operators', 'no_answer'], ['Unavailable operators', 'unavailable']])
    for (const cb of s[field] ?? [])
      sql.push(`INSERT OR IGNORE INTO dispatch_search_outcomes (search_id, company_id, outcome) SELECT ${ref('dispatch_searches', s._id).sql}, ${ref('operator_companies', cb).sql}, '${outcome}' WHERE ${ref('operator_companies', cb).sql} IS NOT NULL;`)
}

for (const c of callouts)
  upsert('callouts', {
    id: randomUUID(), bubble_id: c._id, job_reference: c['Job reference'], job_postcode: c['Job postcode'],
    latitude: c['Postcode latitude'], longitude: c['Postcode longitude'], job_type_id: jobTypeRef(c['Job type']),
    status: calloutStatus(c['Status']), assigned_company_id: ref('operator_companies', c['Assigned operator']), assigned_at: c['Assigned at'],
    assigned_by: ref('users', c['Assigned by']), escalated_at: c['Escalated at'], escalated_by: ref('users', c['Escalated by']),
    escalation_note: c['Escalation note'], created_by: ref('users', c['Created By']), created_at: c['Created Date'],
  })

const file = join('exports', 'import.sql')
writeFileSync(file, sql.join('\n') + '\n')
console.log(`Wrote ${sql.length} statements to ${file}${uploaded ? `, uploaded ${uploaded} files` : ''}`)

if (!DRY) {
  console.log(`Loading into D1 (${LOCAL ? 'local' : 'live'})…`)
  wrangler('d1', 'execute', DB_NAME, where, '--file', file, '--yes')
  console.log('Done.')
}
rmSync(tmp, { recursive: true, force: true })
