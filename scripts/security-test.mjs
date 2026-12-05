#!/usr/bin/env node
// Checks that each role can reach only what it should. Run against LOCAL dev only:
//   npx wrangler d1 migrations apply ultima --local
//   import data (Import from Bubble page, scripts/import-from-bubble.mjs --local, or any local data with the users below)
//   npx wrangler dev   (with DEV_LOGIN_LINKS=true in .dev.vars)
//   node scripts/security-test.mjs
// Expects local users: a staff admin (ADMIN_EMAIL), an operator company admin (OP_EMAIL), a dispatcher (DISP_EMAIL).

const BASE = process.env.BASE_URL ?? 'http://localhost:8787'
if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error('Refusing to run against a non-local server')
const ADMIN = process.env.ADMIN_EMAIL ?? 'admin@example.org'
const OP = process.env.OP_EMAIL ?? 'op@example.org'
const DISP = process.env.DISP_EMAIL ?? 'disp@example.org'

let failures = 0
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) failures++ }

function client(cookie = '') {
  const call = async (method, path, body, extraHeaders = {}) => {
    const isForm = body instanceof FormData
    const res = await fetch(BASE + '/api' + path, {
      method,
      headers: { 'X-Requested-With': 'ultima', ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
      redirect: 'manual',
    })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, text, headers: res.headers }
  }
  return { get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b ?? {}, h), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p) }
}

async function signIn(email) {
  const anon = client()
  const link = await anon.post('/auth/link', { email })
  const token = new URL(link.json.devLink).searchParams.get('token')
  const v = await anon.post('/auth/verify', { token })
  const cookie = v.headers.get('set-cookie').split(';')[0]
  const again = await anon.post('/auth/verify', { token })
  ok(again.status === 400, `sign-in link for ${email} works only once`)
  return client(cookie)
}

const anon = client()
ok((await anon.get('/admin/operators')).status === 401, 'anonymous blocked from operators')
ok((await anon.get('/filters')).status === 401, 'anonymous blocked from filters')
ok((await anon.post('/dispatch/search', { postcode: 'OX1 1BP' })).status === 401, 'anonymous blocked from dispatch')
const unknown = await anon.post('/auth/link', { email: 'nobody@nowhere.test' })
ok(unknown.status === 200 && !unknown.json.devLink, 'unknown email gets no link and no hint')
ok((await client().post('/auth/link', { email: ADMIN }, { 'X-Requested-With': '' })).status === 403, 'requests without the CSRF header are refused')

const admin = await signIn(ADMIN)
const op = await signIn(OP)
const disp = await signIn(DISP)

ok((await admin.get('/me')).json.user.isStaff === true, 'admin is staff')
const ops = await admin.get('/admin/operators')
ok(ops.status === 200 && ops.json.length >= 2, `admin lists operators (${ops.json?.length})`)
const target = ops.json.find((o) => o.company_filters.length) ?? ops.json[0]
const other = ops.json.find((o) => o.id !== target.id)
const detail = await admin.get(`/admin/operators/${target.id}`)
ok(detail.status === 200 && 'ranking_notes' in detail.json.company, 'admin sees full operator detail')
ok((await admin.patch(`/admin/operators/${target.id}`, { ranking_notes: 'staff only note', rank: 'preferred' })).status === 200, 'admin edits operator')
ok((await admin.get('/admin/metrics')).status === 200, 'admin sees metrics')
ok((await disp.get('/admin/import/status')).status === 403, 'dispatcher blocked from import')
ok((await op.post('/admin/import/file')).status === 403, 'operator blocked from import')
ok((await client().get('/admin/import/status')).status === 401, 'signed-out user blocked from import')

// Dispatcher
ok((await disp.get('/me')).json.user.canDispatch === true, 'dispatcher can dispatch')
ok((await disp.get('/admin/operators')).status === 403, 'dispatcher blocked from operators admin')
ok((await disp.get('/admin/metrics')).status === 403, 'dispatcher blocked from metrics')
ok((await disp.patch(`/admin/operators/${target.id}`, { rank: 'good' })).status === 403, 'dispatcher cannot edit operators')
const search = await disp.post('/dispatch/search', { postcode: 'OX1 1BP', radius_miles: 50 })
if (search.status === 200) {
  ok(search.json.results.length >= 1, `dispatcher search finds operators (${search.json.results.length})`)
  ok(search.json.results.every((r) => r.rank === null && r.ranking_notes === null), 'dispatcher does not see rank or notes')
  const sid = search.json.search_id
  ok((await disp.post(`/dispatch/searches/${sid}/outcome`, { company_id: search.json.results[0].id, outcome: 'no_answer' })).status === 200, 'dispatcher logs outcome')
  ok((await disp.post(`/dispatch/searches/${sid}/accept`, { company_id: search.json.results[0].id })).status === 200, 'dispatcher records acceptance')
  const staffSearch = await admin.post('/dispatch/search', { postcode: 'OX1 1BP', radius_miles: 50 })
  ok(staffSearch.json.results.some((r) => r.rank !== null), 'staff search includes rank')
} else console.log(`SKIP dispatch search (${search.json?.error}); postcode lookup needs internet`)
ok((await disp.get(`/dispatch/operators/${target.id}/checks`)).status === 200, 'dispatcher sees operator checks')
ok((await disp.get('/dispatch/callouts')).status === 200, 'dispatcher lists callouts')

// Operator
const me = (await op.get('/me')).json.user
ok(me.isOperator && !me.isStaff && !me.canDispatch, 'operator is only an operator')
const mine = await op.get('/portal/company')
ok(mine.status === 200 && !('rank' in mine.json) && !('ranking_notes' in mine.json), 'operator sees own company without rank or notes')
ok((await op.get('/admin/operators')).status === 403, 'operator blocked from operators admin')
ok((await op.get(`/admin/operators/${other.id}`)).status === 403, 'operator blocked from another company')
ok((await op.post('/dispatch/search', { postcode: 'OX1 1BP' })).status === 403, 'operator blocked from dispatch')
ok((await op.get('/dispatch/callouts')).status === 403, 'operator blocked from callouts')
if (me.company_admin) {
  ok((await op.patch('/portal/company', { duty_phone: '01234 567890', rank: 'preferred', company_name: 'Hacked' })).status === 200, 'company admin updates duty details')
  const after = (await admin.get(`/admin/operators/${mine.json.id}`)).json.company
  ok(after.duty_phone === '01234 567890' && after.company_name !== 'Hacked', 'only allowed fields change')
}
const form = new FormData()
form.set('title', 'Public liability insurance')
form.set('expiry', '2027-06-30')
form.set('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'insurance.pdf')
const up = await op.post('/portal/documents', form)
ok(up.status === 200, 'operator uploads a document')
const docs = (await op.get('/portal/documents')).json.documents
ok(docs.some((d) => d.id === up.json.id && d.review_status === 'in_review'), 'upload is waiting for review')
ok((await op.get(`/files/${up.json.id}`)).status === 200, 'operator opens own file')
ok((await disp.get(`/files/${up.json.id}`)).status === 404, 'dispatcher cannot open operator files')
ok((await op.post(`/admin/evidence/${up.json.id}/review`, { approve: true })).status === 403, 'operator cannot approve own document')
ok((await admin.post(`/admin/evidence/${up.json.id}/review`, { approve: true })).status === 200, 'staff approves document')
ok((await admin.get(`/files/${up.json.id}`)).status === 200, 'staff opens file')

// Revoking access takes effect immediately
const users = (await admin.get('/admin/users')).json
const dispRow = users.find((u) => u.email === DISP)
await admin.patch(`/admin/users/${dispRow.id}`, { dispatcher_access_revoked: true })
ok((await disp.get('/dispatch/callouts')).status === 403, 'revoked dispatcher blocked at once')
await admin.patch(`/admin/users/${dispRow.id}`, { dispatcher_access_revoked: false })
await admin.patch(`/admin/users/${dispRow.id}`, { disabled: true })
ok((await disp.get('/me')).json.user === null, 'disabled user is signed out')
await admin.patch(`/admin/users/${dispRow.id}`, { disabled: false })
const adminRow = users.find((u) => u.email === ADMIN)
ok((await admin.patch(`/admin/users/${adminRow.id}`, { account_role: 'operator' })).status === 400, 'admin cannot demote themselves')

await op.post('/auth/logout')
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
