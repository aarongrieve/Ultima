#!/usr/bin/env node
// Copy Ultima's data from Bubble into Supabase. Safe to re-run: every row is
// upserted on its Bubble id, so running it again just refreshes the data.
//
// Usage (see README for where each value comes from):
//   BUBBLE_APP=ultima-38065 BUBBLE_VERSION=version-test BUBBLE_API_TOKEN=... \
//   SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
//   node scripts/import-from-bubble.mjs
//
// Add --skip-files to leave document files on Bubble's CDN (their URLs are kept).

import { createClient } from '@supabase/supabase-js'

const env = (k, fallback) => {
  const v = process.env[k] ?? fallback
  if (v === undefined) throw new Error(`Missing ${k}`)
  return v
}
const APP = env('BUBBLE_APP', 'ultima-38065')
const VERSION = env('BUBBLE_VERSION', 'version-test') // use "live" once the Bubble app is deployed
const TOKEN = env('BUBBLE_API_TOKEN')
const BASE = process.env.BUBBLE_BASE_URL ?? `https://${APP}.bubbleapps.io`
const SKIP_FILES = process.argv.includes('--skip-files')

const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

// ---------------------------------------------------------------------------
async function fetchAll(type) {
  const prefix = VERSION === 'live' ? '' : `/${VERSION}`
  const out = []
  let cursor = 0
  for (;;) {
    const res = await fetch(`${BASE}${prefix}/api/1.1/obj/${type}?limit=100&cursor=${cursor}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    if (!res.ok) throw new Error(`Bubble ${type}: ${res.status} ${await res.text()}`)
    const { response } = await res.json()
    out.push(...response.results)
    if (!response.remaining) break
    cursor += response.results.length
  }
  console.log(`  fetched ${out.length} ${type}`)
  return out
}

const slug = (s) => (s ? String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') : null)
const date = (s) => (s ? String(s).slice(0, 10) : null)
const ts = (s) => s ?? null

const enumOf = (allowed, fallback = null) => (v) => {
  const s = slug(v)
  if (!s) return fallback
  if (allowed.includes(s)) return s
  // Bubble display text sometimes differs from the option key, e.g. "Road traffic accident cleaning + ATP"
  return fallback
}
const availability = enumOf(['available_for_callouts', 'unavailable', 'confirm_by_phone'], 'confirm_by_phone')
const rank = enumOf(['unrated', 'preferred', 'good', 'needs_improvement'], 'unrated')
const role = enumOf(['super_admin', 'admin', 'dispatcher', 'operator'])
const calloutStatus = enumOf(['awaiting_assignment', 'assigned', 'escalated'], 'awaiting_assignment')
const reviewStatus = (v) => {
  const s = slug(v)
  if (['draft', 'in_review', 'approved', 'rejected', 'superseded'].includes(s)) return s
  if (s === 'submitted' || s === 'pending') return 'in_review'
  if (s === 'accepted' || s === 'verified') return 'approved'
  return 'draft'
}

async function upsert(table, rows, onConflict = 'bubble_id') {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + 200), { onConflict })
    if (error) throw new Error(`${table}: ${error.message}`)
  }
  console.log(`  upserted ${rows.length} ${table}`)
}

async function idMap(table) {
  const map = new Map()
  let from = 0
  for (;;) {
    const { data, error } = await db.from(table).select('id, bubble_id').not('bubble_id', 'is', null).range(from, from + 999)
    if (error) throw error
    for (const r of data) map.set(r.bubble_id, r.id)
    if (data.length < 1000) break
    from += 1000
  }
  return map
}

// ---------------------------------------------------------------------------
console.log(`Importing from ${BASE} (${VERSION})`)

// 1. Reference data
console.log('Filters and job types')
const bFilters = await fetchAll('operator_filter')
await upsert('operator_filters', bFilters.map((f) => ({
  bubble_id: f._id, name: f['Name'] ?? f['Name key'] ?? 'Unnamed', category: f['Category'] ?? 'Services', archived: Boolean(f['Archived']),
})))
const bJobTypes = await fetchAll('dispatch_job_type')
// Job types are unique by name; link existing seeded rows to their Bubble ids by name.
for (const j of bJobTypes) {
  const name = j['Name'] ?? j['Name key']
  if (!name) continue
  const { data: existing } = await db.from('dispatch_job_types').select('id').eq('name_key', name.trim().toLowerCase()).maybeSingle()
  if (existing) await db.from('dispatch_job_types').update({ bubble_id: j._id }).eq('id', existing.id)
  else await db.from('dispatch_job_types').insert({ name, bubble_id: j._id })
}
const { data: jtRows } = await db.from('dispatch_job_types').select('id, name, bubble_id')
const jobTypeByName = new Map(jtRows.map((j) => [j.name.trim().toLowerCase(), j.id]))
const jobTypeByBubble = new Map(jtRows.filter((j) => j.bubble_id).map((j) => [j.bubble_id, j.id]))
const jobTypeId = (optionText, bubbleRef) => jobTypeByBubble.get(bubbleRef) ?? jobTypeByName.get(String(optionText ?? '').trim().toLowerCase()) ?? null

// 2. Companies
console.log('Operator companies')
const bCompanies = await fetchAll('operator_company')
await upsert('operator_companies', bCompanies.map((c) => ({
  bubble_id: c._id,
  company_name: c['Company name'] ?? 'Unnamed company',
  archived: Boolean(c['Archived']),
  availability: availability(c['Availability']),
  available_until: date(c['Available until']),
  rank: rank(c['Rank']),
  ranking_notes: c['Ranking notes'] ?? null,
  duty_contact_name: c['Duty contact name'] ?? null,
  duty_phone: c['Duty phone'] ?? null,
  duty_email: c['Duty email'] ?? null,
  backup_phone: c['Backup phone'] ?? null,
  website: c['Website'] ?? null,
  postal_address: c['Postal address'] ?? null,
  base_postcode: c['Base postcode'] ?? null,
  dispatch_postcode: c['Dispatch postcode confirmed'] ?? null,
  dispatch_latitude: c['Dispatch latitude'] ?? null,
  dispatch_longitude: c['Dispatch longitude'] ?? null,
  travel_radius_miles: c['Travel radius miles'] ?? null,
  service_restrictions: c['Service restrictions'] ?? null,
  company_registration_number: c['Company registration number'] ?? null,
  vat_number: c['VAT number'] ?? null,
  waste_carrier_licence_number: c['Waste carrier licence number'] ?? null,
  membership_due_date: date(c['Membership due date']),
  profile_last_confirmed_at: ts(c['Profile last confirmed']),
  operator_setup_step: c['Operator setup step'] ?? 0,
  legacy_admin_notes: c['Legacy admin notes'] ?? null,
  legacy_import_reference: c['Legacy import reference'] ?? null,
  legacy_insurance_expiry: date(c['Legacy insurance expiry']),
  legacy_insurance_type: c['Legacy insurance type'] ?? null,
  legacy_member_numbers: c['Legacy member numbers'] ?? [],
  legacy_training_attendance: c['Legacy training attendance'] ?? null,
  legacy_waste_carrier_licence_expiry: date(c['Legacy waste carrier licence expiry']),
  standardised_imported_notes: c['Standardised imported notes'] ?? null,
  oxford_demo_record: Boolean(c['Oxford demo record']),
  created_at: c['Created Date'],
})))
const companyIds = await idMap('operator_companies')
const filterIds = await idMap('operator_filters')

const links = []
for (const c of bCompanies) {
  const cid = companyIds.get(c._id)
  for (const [field, link] of [['Operator filters', 'service'], ['Equipped for', 'equipped_for'], ['Experienced in', 'experienced_in']]) {
    for (const fb of c[field] ?? []) {
      const fid = filterIds.get(fb)
      if (fid) links.push({ company_id: cid, filter_id: fid, link })
    }
  }
}
await upsert('company_filters', links, 'company_id,filter_id,link')

// 3. Users -> auth users + profiles. Passwords can't be exported from Bubble,
//    so users sign in with an emailed link the first time.
console.log('Users')
const bUsers = await fetchAll('user')
const { data: authList } = await db.auth.admin.listUsers({ perPage: 1000 })
const authByEmail = new Map(authList.users.map((u) => [u.email?.toLowerCase(), u.id]))
const userIds = new Map()
for (const u of bUsers) {
  const email = (u.authentication?.email?.email ?? u.email ?? '').toLowerCase()
  if (!email) continue
  let id = authByEmail.get(email)
  if (!id) {
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true })
    if (error) { console.warn(`  could not create ${email}: ${error.message}`); continue }
    id = data.user.id
  }
  userIds.set(u._id, id)
  const { error } = await db.from('profiles').upsert({
    id, email, bubble_id: u._id,
    account_role: role(u['Account role']),
    ultima_admin: Boolean(u['Ultima admin']),
    dispatcher_access_revoked: Boolean(u['Dispatcher access revoked']),
  })
  if (error) console.warn(`  profile ${email}: ${error.message}`)
}
console.log(`  linked ${userIds.size} users`)

// 4. Memberships
console.log('Memberships')
const bMemberships = await fetchAll('operator_membership')
await upsert('operator_memberships', bMemberships.filter((m) => companyIds.get(m['Company'])).map((m) => ({
  bubble_id: m._id,
  company_id: companyIds.get(m['Company']),
  member_id: userIds.get(m['Member']) ?? null,
  invitation_email: m['Invitation email'] ?? null,
  invitation_sent_at: ts(m['Invitation sent at']),
  invitation_accepted_at: ts(m['Invitation accepted at']),
  active: m['Active'] !== false,
  company_admin: Boolean(m['Company admin']),
})))
const membershipIds = await idMap('operator_memberships')
for (const u of bUsers) {
  const mid = membershipIds.get(u['Current membership'])
  if (mid && userIds.get(u._id)) await db.from('profiles').update({ current_membership_id: mid }).eq('id', userIds.get(u._id))
}
for (const c of bCompanies) {
  const mid = membershipIds.get(c['Portal invitation'])
  if (mid) await db.from('operator_companies').update({ portal_invitation_id: mid }).eq('id', companyIds.get(c._id))
}

// 5. Evidence (and files)
console.log('Evidence submissions')
const bEvidence = await fetchAll('evidence_submission')
const evidenceRows = []
for (const e of bEvidence) {
  const cid = companyIds.get(e['Company'])
  if (!cid) continue
  let file_path = null
  const url = e['Document'] ? (String(e['Document']).startsWith('//') ? `https:${e['Document']}` : e['Document']) : null
  if (url && !SKIP_FILES) {
    const res = await fetch(url)
    if (res.ok) {
      const name = decodeURIComponent(url.split('/').pop()).replace(/[^\w.-]+/g, '_')
      file_path = `${cid}/bubble-${e._id}-${name}`
      const { error } = await db.storage.from('evidence').upload(file_path, await res.arrayBuffer(), {
        contentType: res.headers.get('content-type') ?? 'application/octet-stream', upsert: true,
      })
      if (error) { console.warn(`  file ${url}: ${error.message}`); file_path = null }
    }
  }
  evidenceRows.push({
    bubble_id: e._id,
    company_id: cid,
    document_title: e['Document title'] ?? null,
    evidence_summary: e['Evidence summary'] ?? null,
    file_path,
    legacy_file_url: url,
    document_expiry_date: date(e['Document expiry date']),
    required_for_work: Boolean(e['Required for work']),
    review_status: reviewStatus(e['Review status']),
    review_reason: e['Review reason'] ?? null,
    submitted_at: ts(e['Submitted at']),
    submitted_by: userIds.get(e['Submitted by']) ?? null,
    oxford_demo_record: Boolean(e['Oxford demo record']),
    created_at: e['Created Date'],
  })
}
await upsert('evidence_submissions', evidenceRows)
const evidenceIds = await idMap('evidence_submissions')

// 6. Approvals
console.log('Approvals')
const bApprovals = await fetchAll('operator_approval')
await upsert('operator_approvals', bApprovals.map((a) => ({
  bubble_id: a._id,
  company_id: companyIds.get(a['Operator company']),
  job_type_id: jobTypeId(a['Job type'], a['Dispatch job type']),
  valid_until: date(a['Valid until']),
  no_end_date: Boolean(a['No end date']),
  reviewed_by: userIds.get(a['Reviewed by']) ?? null,
  reviewed_evidence_id: evidenceIds.get(a['Reviewed evidence']) ?? null,
  oxford_demo_record: Boolean(a['Oxford demo record']),
})).filter((a) => a.company_id && a.job_type_id))
const approvalIds = await idMap('operator_approvals')

// 7. Document requests
console.log('Document requests')
const bRequests = await fetchAll('document_request')
await upsert('document_requests', bRequests.filter((r) => companyIds.get(r['Company'])).map((r) => ({
  bubble_id: r._id,
  company_id: companyIds.get(r['Company']),
  approval_id: approvalIds.get(r['Approval']) ?? null,
  replacement_for_id: evidenceIds.get(r['Replacement for']) ?? null,
  document_title: r['Document title'] ?? 'Document',
  requested_job_type: r['Requested job type'] ?? null,
  request_key: r['Request key'] ?? null,
  emailed_at: ts(r['Emailed at']),
  email_attempt_started_at: ts(r['Email attempt started']),
  submitted_at: ts(r['Submitted at']),
  cancelled_at: ts(r['Cancelled at']),
  created_by: userIds.get(r['Created By']) ?? null,
})))
const requestIds = await idMap('document_requests')
for (const e of bEvidence) {
  const rid = requestIds.get(e['Document request'])
  if (rid && evidenceIds.get(e._id)) await db.from('evidence_submissions').update({ document_request_id: rid }).eq('id', evidenceIds.get(e._id))
}

// 8. Dispatch log
console.log('Dispatch searches')
const bSearches = await fetchAll('dispatch_search')
await upsert('dispatch_searches', bSearches.map((s) => ({
  bubble_id: s._id,
  postcode_district: s['Postcode district'] ?? null,
  radius_miles: s['Radius miles'] ?? null,
  job_type_searched: s['Job type searched'] ?? null,
  coverage_label: s['Coverage label'] ?? null,
  approved_matches: s['Approved matches'] ?? null,
  accepted_company_id: companyIds.get(s['Accepted operator']) ?? null,
  phone_outcome: s['Phone outcome'] ?? null,
  phone_outcome_at: ts(s['Phone outcome at']),
  minutes_to_acceptance: s['Minutes to acceptance'] ?? null,
  created_by: userIds.get(s['Created By']) ?? null,
  created_at: s['Created Date'],
})))
const searchIds = await idMap('dispatch_searches')
const outcomes = []
for (const s of bSearches) {
  for (const [field, outcome] of [['No answer operators', 'no_answer'], ['Unavailable operators', 'unavailable']]) {
    for (const cb of s[field] ?? []) {
      const cid = companyIds.get(cb)
      if (cid) outcomes.push({ search_id: searchIds.get(s._id), company_id: cid, outcome })
    }
  }
}
await upsert('dispatch_search_outcomes', outcomes, 'search_id,company_id,outcome')

// 9. Callouts
console.log('Callouts')
const bCallouts = await fetchAll('callout')
await upsert('callouts', bCallouts.map((c) => ({
  bubble_id: c._id,
  job_reference: c['Job reference'] ?? null,
  job_postcode: c['Job postcode'] ?? null,
  latitude: c['Postcode latitude'] ?? null,
  longitude: c['Postcode longitude'] ?? null,
  job_type_id: jobTypeId(c['Job type']),
  status: calloutStatus(c['Status']),
  assigned_company_id: companyIds.get(c['Assigned operator']) ?? null,
  assigned_at: ts(c['Assigned at']),
  assigned_by: userIds.get(c['Assigned by']) ?? null,
  escalated_at: ts(c['Escalated at']),
  escalated_by: userIds.get(c['Escalated by']) ?? null,
  escalation_note: c['Escalation note'] ?? null,
  created_by: userIds.get(c['Created By']) ?? null,
  created_at: c['Created Date'],
})))

console.log('Done.')
