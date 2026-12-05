import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import type { Evidence, FilterLink, JobType, OperatorCompany, OperatorFilter } from '../../lib/types'
import { availabilityLabel, rankLabel } from '../../lib/types'
import { lookupPostcode } from '../../lib/geo'
import { fmtDate, fmtDateTime } from '../../lib/format'
import { AvailabilityBadge, RankBadge, ReviewBadge } from '../../components/badges'
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select, Textarea } from '../../components/ui'

interface Approval { id: string; job_type_id: string; valid_until: string | null; no_end_date: boolean; dispatch_job_types: { name: string } | null }
interface Membership { id: string; invitation_email: string | null; invitation_sent_at: string | null; invitation_accepted_at: string | null; active: boolean; company_admin: boolean; profiles: { email: string } | null }

const linkLabels: Record<FilterLink, string> = { service: 'Services', equipped_for: 'Equipped for', experienced_in: 'Experienced in' }

export default function OperatorDetail() {
  const { id } = useParams<{ id: string }>()
  const [c, setC] = useState<OperatorCompany | null>(null)
  const [draft, setDraft] = useState<Partial<OperatorCompany>>({})
  const [filters, setFilters] = useState<OperatorFilter[]>([])
  const [links, setLinks] = useState<{ filter_id: string; link: FilterLink }[]>([])
  const [jobTypes, setJobTypes] = useState<JobType[]>([])
  const [approvals, setApprovals] = useState<Approval[]>([])
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [members, setMembers] = useState<Membership[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function load() {
    const [co, f, jt, ap, ev, mem] = await Promise.all([
      supabase.from('operator_companies').select('*, company_filters(filter_id, link)').eq('id', id!).single(),
      supabase.from('operator_filters').select('*').order('category').order('name'),
      supabase.from('dispatch_job_types').select('*').eq('archived', false).order('name'),
      supabase.from('operator_approvals').select('id, job_type_id, valid_until, no_end_date, dispatch_job_types(name)').eq('company_id', id!),
      supabase.from('evidence_submissions').select('*').eq('company_id', id!).order('created_at', { ascending: false }),
      supabase.from('operator_memberships').select('id, invitation_email, invitation_sent_at, invitation_accepted_at, active, company_admin, profiles:member_id(email)').eq('company_id', id!),
    ])
    if (co.error) return setError(co.error.message)
    setC(co.data as OperatorCompany)
    setDraft({})
    setLinks((co.data as OperatorCompany).company_filters ?? [])
    setFilters((f.data as OperatorFilter[]) ?? [])
    setJobTypes((jt.data as JobType[]) ?? [])
    setApprovals((ap.data as unknown as Approval[]) ?? [])
    setEvidence((ev.data as Evidence[]) ?? [])
    setMembers((mem.data as unknown as Membership[]) ?? [])
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  if (!c) return error ? <ErrorText error={error} /> : <p className="text-sm text-slate-500">Loading…</p>

  const v = <K extends keyof OperatorCompany>(k: K) => (k in draft ? draft[k] : c[k]) as OperatorCompany[K]
  const setField = (k: keyof OperatorCompany, value: unknown) => setDraft((d) => ({ ...d, [k]: value === '' ? null : value }))
  const text = (k: keyof OperatorCompany, label: string, type = 'text') => (
    <Field label={label}>
      <Input type={type} value={(v(k) as string | number | null) ?? ''} onChange={(e) => setField(k, e.target.value)} />
    </Field>
  )

  async function save() {
    setBusy(true)
    setError(null)
    const patch: Partial<OperatorCompany> = { ...draft }
    // Re-geocode if the dispatch postcode changed
    if ('dispatch_postcode' in draft && draft.dispatch_postcode) {
      const p = await lookupPostcode(draft.dispatch_postcode)
      if (!p) {
        setBusy(false)
        return setError(`Couldn't find the postcode "${draft.dispatch_postcode}". Check it and try again.`)
      }
      patch.dispatch_postcode = p.postcode
      patch.dispatch_latitude = p.latitude
      patch.dispatch_longitude = p.longitude
    }
    const { error } = await supabase.from('operator_companies').update(patch).eq('id', c!.id)
    setBusy(false)
    if (error) return setError(error.message)
    setSaved('Saved')
    setTimeout(() => setSaved(null), 2000)
    load()
  }

  async function toggleLink(filter_id: string, link: FilterLink) {
    const has = links.some((l) => l.filter_id === filter_id && l.link === link)
    const res = has
      ? await supabase.from('company_filters').delete().match({ company_id: c!.id, filter_id, link })
      : await supabase.from('company_filters').insert({ company_id: c!.id, filter_id, link })
    if (res.error) return setError(res.error.message)
    setLinks(has ? links.filter((l) => !(l.filter_id === filter_id && l.link === link)) : [...links, { filter_id, link }])
  }

  async function addApproval(job_type_id: string, valid_until: string, no_end_date: boolean) {
    const { data: auth } = await supabase.auth.getUser()
    const { error } = await supabase.from('operator_approvals').insert({ company_id: c!.id, job_type_id, valid_until: valid_until || null, no_end_date, reviewed_by: auth.user?.id })
    if (error) setError(error.message)
    else load()
  }

  async function removeApproval(aid: string) {
    if (!window.confirm('Remove this approval?')) return
    const { error } = await supabase.from('operator_approvals').delete().eq('id', aid)
    if (error) setError(error.message)
    else load()
  }

  async function invite(email: string, companyAdmin: boolean) {
    const { data, error } = await supabase.functions.invoke('invite-operator', { body: { company_id: c!.id, email, company_admin: companyAdmin } })
    if (error || data?.error) setError(data?.error ?? error?.message ?? 'Invite failed')
    else load()
  }

  async function setMember(mid: string, patch: Partial<Membership>) {
    const { error } = await supabase.from('operator_memberships').update(patch).eq('id', mid)
    if (error) setError(error.message)
    else load()
  }

  const grouped = filters.reduce<Record<string, OperatorFilter[]>>((acc, f) => {
    if (f.archived && !links.some((l) => l.filter_id === f.id)) return acc
    ;(acc[f.category] ??= []).push(f)
    return acc
  }, {})

  return (
    <>
      <div className="mb-2 text-sm"><Link to="/operators" className="text-brand-700 hover:underline">← Operators</Link></div>
      <PageHeader
        title={c.company_name}
        subtitle={`Last confirmed ${fmtDate(c.profile_last_confirmed_at)} · Updated ${fmtDateTime(c.updated_at)}`}
        actions={
          <>
            {saved && <span className="self-center text-sm text-emerald-700">{saved}</span>}
            <Button variant="secondary" onClick={() => setField('archived', !v('archived'))}>{v('archived') ? 'Restore' : 'Archive'}</Button>
            <Button onClick={save} disabled={busy || Object.keys(draft).length === 0}>Save changes</Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <AvailabilityBadge value={v('availability')} />
        <RankBadge value={v('rank')} />
        {v('archived') && <Badge tone="red">Archived</Badge>}
        {c.dispatch_latitude == null && <Badge tone="amber">No dispatch location</Badge>}
      </div>
      <ErrorText error={error} />

      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Section title="Duty contact">
            <div className="grid gap-4 sm:grid-cols-2">
              {text('company_name', 'Company name')}
              {text('duty_contact_name', 'Duty contact name')}
              {text('duty_phone', 'Duty phone', 'tel')}
              {text('backup_phone', 'Backup phone', 'tel')}
              {text('duty_email', 'Duty email', 'email')}
              {text('website', 'Website')}
            </div>
          </Section>

          <Section title="Dispatch">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Availability">
                <Select value={v('availability')} onChange={(e) => setField('availability', e.target.value)}>
                  {Object.entries(availabilityLabel).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
              {text('available_until', 'Available until', 'date')}
              {text('travel_radius_miles', 'Travel radius (miles)', 'number')}
              {text('base_postcode', 'Base postcode')}
              <Field label="Dispatch postcode" hint={c.dispatch_latitude != null ? `${c.dispatch_latitude.toFixed(4)}, ${c.dispatch_longitude?.toFixed(4)}` : 'Saving looks up the location'}>
                <Input value={v('dispatch_postcode') ?? ''} onChange={(e) => setField('dispatch_postcode', e.target.value)} />
              </Field>
              <Field label="Rank">
                <Select value={v('rank')} onChange={(e) => setField('rank', e.target.value)}>
                  {Object.entries(rankLabel).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </Field>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Ranking notes"><Textarea value={v('ranking_notes') ?? ''} onChange={(e) => setField('ranking_notes', e.target.value)} /></Field>
              <Field label="Service restrictions"><Textarea value={v('service_restrictions') ?? ''} onChange={(e) => setField('service_restrictions', e.target.value)} /></Field>
            </div>
          </Section>

          <Section title="Services and equipment">
            {Object.keys(grouped).length === 0 && <p className="text-sm text-slate-500">No filters yet. Add them under Filters & job types.</p>}
            <div className="space-y-4">
              {(Object.keys(linkLabels) as FilterLink[]).map((lk) => (
                <div key={lk}>
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{linkLabels[lk]}</div>
                  <div className="flex flex-wrap gap-2">
                    {Object.values(grouped).flat().map((f) => {
                      const on = links.some((l) => l.filter_id === f.id && l.link === lk)
                      return (
                        <button key={f.id} onClick={() => toggleLink(f.id, lk)}
                          className={`rounded-full px-3 py-1 text-xs ring-1 ring-inset ${on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:ring-brand-500'}`}>
                          {f.name}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section title="Company details">
            <div className="grid gap-4 sm:grid-cols-2">
              {text('company_registration_number', 'Company registration number')}
              {text('vat_number', 'VAT number')}
              {text('waste_carrier_licence_number', 'Waste carrier licence number')}
              {text('membership_due_date', 'Membership due date', 'date')}
            </div>
            <div className="mt-4"><Field label="Postal address"><Textarea value={v('postal_address') ?? ''} onChange={(e) => setField('postal_address', e.target.value)} /></Field></div>
          </Section>

          <Section title="Imported records">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <Item label="Member numbers">{c.legacy_member_numbers?.join(', ') || '—'}</Item>
              <Item label="Training attended">{c.legacy_training_attendance ?? '—'}</Item>
              <Item label="Insurance">{c.legacy_insurance_type ?? '—'} · expires {fmtDate(c.legacy_insurance_expiry)}</Item>
              <Item label="Waste carrier licence expiry">{fmtDate(c.legacy_waste_carrier_licence_expiry)}</Item>
              <Item label="Import reference">{c.legacy_import_reference ?? '—'}</Item>
            </dl>
            <div className="mt-4"><Field label="Notes"><Textarea rows={5} value={v('standardised_imported_notes') ?? ''} onChange={(e) => setField('standardised_imported_notes', e.target.value)} /></Field></div>
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Approved job types">
            <ul className="space-y-2 text-sm">
              {approvals.length === 0 && <li className="text-slate-500">Not approved for any job type yet.</li>}
              {approvals.map((a) => {
                const expired = !a.no_end_date && a.valid_until && new Date(a.valid_until) < new Date()
                return (
                  <li key={a.id} className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium">{a.dispatch_job_types?.name}</div>
                      <div className={`text-xs ${expired ? 'text-red-600' : 'text-slate-500'}`}>{a.no_end_date ? 'No end date' : `Valid until ${fmtDate(a.valid_until)}`}</div>
                    </div>
                    <button onClick={() => removeApproval(a.id)} className="text-xs text-red-600 hover:underline">Remove</button>
                  </li>
                )
              })}
            </ul>
            <AddApproval jobTypes={jobTypes} onAdd={addApproval} />
          </Section>

          <Section title="Documents">
            <ul className="space-y-3 text-sm">
              {evidence.length === 0 && <li className="text-slate-500">No documents uploaded.</li>}
              {evidence.map((e) => (
                <li key={e.id}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{e.document_title ?? 'Untitled'}</span>
                    <ReviewBadge value={e.review_status} />
                  </div>
                  <div className="text-xs text-slate-500">Expires {fmtDate(e.document_expiry_date)}{e.required_for_work && ' · required for work'}</div>
                </li>
              ))}
            </ul>
            <Link to={`/documents?company=${c.id}`} className="mt-3 inline-block text-sm text-brand-700 hover:underline">Review documents →</Link>
          </Section>

          <Section title="Portal access">
            <ul className="space-y-3 text-sm">
              {members.length === 0 && <li className="text-slate-500">Nobody from this company has portal access.</li>}
              {members.map((m) => (
                <li key={m.id}>
                  <div className="font-medium">{m.profiles?.email ?? m.invitation_email}</div>
                  <div className="text-xs text-slate-500">
                    {m.invitation_accepted_at ? `Joined ${fmtDate(m.invitation_accepted_at)}` : m.invitation_sent_at ? `Invited ${fmtDate(m.invitation_sent_at)}` : 'Not invited'}
                    {m.company_admin && ' · company admin'}{!m.active && ' · disabled'}
                  </div>
                  <div className="mt-1 flex gap-3 text-xs">
                    <button className="text-brand-700 hover:underline" onClick={() => setMember(m.id, { company_admin: !m.company_admin })}>{m.company_admin ? 'Remove admin' : 'Make admin'}</button>
                    <button className="text-red-600 hover:underline" onClick={() => setMember(m.id, { active: !m.active })}>{m.active ? 'Disable' : 'Enable'}</button>
                  </div>
                </li>
              ))}
            </ul>
            <InviteForm defaultEmail={c.duty_email ?? ''} onInvite={invite} />
          </Section>
        </div>
      </div>
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="mb-4 text-base font-semibold">{title}</h2>
      {children}
    </Card>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  )
}

function AddApproval({ jobTypes, onAdd }: { jobTypes: JobType[]; onAdd: (jobTypeId: string, validUntil: string, noEnd: boolean) => void }) {
  const [jt, setJt] = useState('')
  const [until, setUntil] = useState('')
  const [noEnd, setNoEnd] = useState(false)
  return (
    <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
      <Select value={jt} onChange={(e) => setJt(e.target.value)}>
        <option value="">Approve for job type…</option>
        {jobTypes.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
      </Select>
      <div className="flex items-center gap-2">
        <Input type="date" value={until} disabled={noEnd} onChange={(e) => setUntil(e.target.value)} />
        <label className="flex shrink-0 items-center gap-1 text-xs"><input type="checkbox" checked={noEnd} onChange={(e) => setNoEnd(e.target.checked)} /> No end</label>
      </div>
      <Button variant="secondary" className="w-full" disabled={!jt || (!until && !noEnd)} onClick={() => { onAdd(jt, until, noEnd); setJt(''); setUntil(''); setNoEnd(false) }}>Add approval</Button>
    </div>
  )
}

function InviteForm({ defaultEmail, onInvite }: { defaultEmail: string; onInvite: (email: string, admin: boolean) => void }) {
  const [email, setEmail] = useState(defaultEmail)
  const [admin, setAdmin] = useState(true)
  return (
    <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
      <Input type="email" placeholder="Email to invite" value={email} onChange={(e) => setEmail(e.target.value)} />
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> Company admin (can edit duty details)</label>
      <Button variant="secondary" className="w-full" disabled={!email} onClick={() => onInvite(email, admin)}>Send portal invite</Button>
    </div>
  )
}
