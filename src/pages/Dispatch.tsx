import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import type { JobType, OperatorFilter, SearchResult } from '../lib/types'
import { driveMinutes, lookupPostcode, type PostcodeResult } from '../lib/geo'
import { fmtDate } from '../lib/format'
import { AvailabilityBadge, RankBadge } from '../components/badges'
import { Badge, Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Select } from '../components/ui'

interface Checks {
  approvals: { job_type: string; valid_until: string | null; no_end_date: boolean }[]
  evidence: { title: string | null; status: string; expires: string | null; required_for_work: boolean }[]
}

type Outcome = 'no_answer' | 'unavailable'

export default function Dispatch() {
  const { isStaff } = useAuth()
  const [params] = useSearchParams()
  const [postcode, setPostcode] = useState(params.get('postcode') ?? '')
  const [radius, setRadius] = useState(25)
  const [jobTypeId, setJobTypeId] = useState('')
  const [filterIds, setFilterIds] = useState<string[]>([])
  const [approvedOnly, setApprovedOnly] = useState(false)
  const [hideUnavailable, setHideUnavailable] = useState(false)

  const [jobTypes, setJobTypes] = useState<JobType[]>([])
  const [filters, setFilters] = useState<OperatorFilter[]>([])

  const [origin, setOrigin] = useState<PostcodeResult | null>(null)
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [searchId, setSearchId] = useState<string | null>(null)
  const [searchStarted, setSearchStarted] = useState<number>(0)
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({})
  const [accepted, setAccepted] = useState<string | null>(null)
  const [closed, setClosed] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checksFor, setChecksFor] = useState<SearchResult | null>(null)
  const [checks, setChecks] = useState<Checks | null>(null)

  useEffect(() => {
    supabase.from('dispatch_job_types').select('*').eq('archived', false).order('name').then(({ data }) => setJobTypes((data as JobType[]) ?? []))
    supabase.from('operator_filters').select('*').eq('archived', false).order('category').order('name').then(({ data }) => setFilters((data as OperatorFilter[]) ?? []))
  }, [])

  async function search(e?: FormEvent) {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    setResults(null)
    setOutcomes({})
    setAccepted(null)
    setClosed(null)
    const p = await lookupPostcode(postcode)
    if (!p) {
      setBusy(false)
      return setError(`We couldn't find "${postcode}". Check the postcode and try again.`)
    }
    setOrigin(p)
    const { data, error } = await supabase.rpc('search_operators', {
      p_lat: p.latitude,
      p_lng: p.longitude,
      p_radius_miles: radius,
      p_job_type_id: jobTypeId || null,
      p_filter_ids: filterIds.length ? filterIds : null,
      p_include_unavailable: !hideUnavailable,
    })
    if (error) {
      setBusy(false)
      return setError(error.message)
    }
    let rows = (data as SearchResult[]) ?? []
    if (approvedOnly && jobTypeId) rows = rows.filter((r) => r.approved_for_job)
    setResults(rows)
    setBusy(false)

    const jobName = jobTypes.find((j) => j.id === jobTypeId)?.name ?? 'Any approved job type'
    const { data: s } = await supabase
      .from('dispatch_searches')
      .insert({
        postcode: p.postcode,
        postcode_district: p.outcode,
        latitude: p.latitude,
        longitude: p.longitude,
        radius_miles: radius,
        job_type_searched: jobName,
        coverage_label: `${p.outcode} · ${jobName}`,
        approved_matches: rows.filter((r) => r.approved_for_job).length,
        created_by: (await supabase.auth.getUser()).data.user?.id,
      })
      .select('id')
      .single()
    setSearchId(s?.id ?? null)
    setSearchStarted(Date.now())

    // Drive times load after the list so the dispatcher can start calling straight away.
    const mins = await driveMinutes(
      { lat: p.latitude, lng: p.longitude },
      rows.slice(0, 50).map((r) => ({ id: r.id, lat: r.dispatch_latitude, lng: r.dispatch_longitude })),
    )
    if (Object.keys(mins).length) setResults((prev) => prev?.map((r) => ({ ...r, drive_minutes: mins[r.id] ?? null })) ?? prev)
  }

  async function record(r: SearchResult, outcome: Outcome) {
    if (!searchId) return
    setOutcomes((o) => ({ ...o, [r.id]: outcome }))
    await supabase.from('dispatch_search_outcomes').upsert({ search_id: searchId, company_id: r.id, outcome })
  }

  async function accept(r: SearchResult) {
    if (!searchId) return
    const minutes = Math.round((Date.now() - searchStarted) / 6000) / 10
    const { error } = await supabase
      .from('dispatch_searches')
      .update({ accepted_company_id: r.id, phone_outcome: 'Accepted', phone_outcome_at: new Date().toISOString(), minutes_to_acceptance: minutes })
      .eq('id', searchId)
    if (error) return setError(error.message)
    setAccepted(r.id)
  }

  async function closeWithoutCover() {
    if (!searchId) return
    await supabase.from('dispatch_searches').update({ phone_outcome: 'Closed without cover', phone_outcome_at: new Date().toISOString() }).eq('id', searchId)
    setClosed('Search closed without cover. It has been logged for reporting.')
  }

  async function createCallout(r: SearchResult) {
    if (!origin) return
    const ref = window.prompt('Job reference (optional)') ?? ''
    const { data: auth } = await supabase.auth.getUser()
    const { error } = await supabase.from('callouts').insert({
      job_reference: ref || null,
      job_postcode: origin.postcode,
      latitude: origin.latitude,
      longitude: origin.longitude,
      job_type_id: jobTypeId || null,
      status: 'assigned',
      assigned_company_id: r.id,
      assigned_at: new Date().toISOString(),
      assigned_by: auth.user?.id,
      created_by: auth.user?.id,
    })
    if (error) setError(error.message)
    else setClosed(`Callout created and assigned to ${r.company_name}.`)
  }

  async function openChecks(r: SearchResult) {
    setChecksFor(r)
    setChecks(null)
    const { data } = await supabase.rpc('operator_checks', { p_company: r.id })
    setChecks(data as Checks)
  }

  const filterName = (id: string) => filters.find((f) => f.id === id)?.name

  return (
    <>
      <PageHeader title="Find operators" subtitle="Search the network by job postcode, then call down the list" />
      <Card className="mb-6">
        <form onSubmit={search} className="grid gap-4 md:grid-cols-4">
          <Field label="Job postcode">
            <Input required placeholder="e.g. OX1 1BP or CF10" value={postcode} onChange={(e) => setPostcode(e.target.value)} autoFocus />
          </Field>
          <Field label="Job type">
            <Select value={jobTypeId} onChange={(e) => setJobTypeId(e.target.value)}>
              <option value="">Any job type</option>
              {jobTypes.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </Select>
          </Field>
          <Field label={`Search radius: ${radius} miles`}>
            <input type="range" min={5} max={150} step={5} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="mt-2 w-full accent-brand-600" />
          </Field>
          <div className="flex items-end">
            <Button type="submit" disabled={busy} className="w-full">{busy ? 'Searching…' : 'Search operators'}</Button>
          </div>
          <div className="md:col-span-4">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Must offer</div>
            <div className="flex flex-wrap gap-2">
              {filters.map((f) => {
                const on = filterIds.includes(f.id)
                return (
                  <button type="button" key={f.id} onClick={() => setFilterIds(on ? filterIds.filter((x) => x !== f.id) : [...filterIds, f.id])}
                    className={`rounded-full px-3 py-1 text-xs ring-1 ring-inset ${on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:ring-brand-500'}`}>
                    {f.name}
                  </button>
                )
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-600">
              <label className="flex items-center gap-2"><input type="checkbox" checked={approvedOnly} onChange={(e) => setApprovedOnly(e.target.checked)} disabled={!jobTypeId} /> Approved for this job type only</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={hideUnavailable} onChange={(e) => setHideUnavailable(e.target.checked)} /> Hide unavailable</label>
            </div>
          </div>
        </form>
      </Card>

      <ErrorText error={error} />
      {closed && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{closed}</p>}

      {results && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              <strong>{results.length}</strong> operators within {radius} miles of <strong>{origin?.postcode}</strong>
              {jobTypeId && <> · <strong>{results.filter((r) => r.approved_for_job).length}</strong> approved for this job</>}
            </p>
            {searchId && !accepted && !closed && <Button variant="secondary" onClick={closeWithoutCover}>Close without cover</Button>}
          </div>
          {results.length === 0 ? (
            <Empty>No operators found. Try a wider radius or fewer filters.</Empty>
          ) : (
            <ol className="space-y-3">
              {results.map((r, i) => {
                const o = outcomes[r.id]
                const isAccepted = accepted === r.id
                return (
                  <li key={r.id} className={`rounded-xl border bg-white p-4 shadow-sm ${isAccepted ? 'border-emerald-400 ring-2 ring-emerald-100' : o ? 'border-slate-200 opacity-60' : 'border-slate-200'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-64 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm text-slate-400">{i + 1}.</span>
                          <span className="font-semibold">{r.company_name}</span>
                          <AvailabilityBadge value={r.availability} />
                          {jobTypeId && (r.approved_for_job ? <Badge tone="green">Approved{r.approval_valid_until && ` to ${fmtDate(r.approval_valid_until)}`}</Badge> : <Badge tone="red">Not approved</Badge>)}
                          {isStaff && <RankBadge value={r.rank} />}
                          {!r.within_operator_radius && <Badge tone="amber">Outside their {r.travel_radius_miles} mi radius</Badge>}
                          {o && <Badge>{o === 'no_answer' ? 'No answer' : 'Unavailable'}</Badge>}
                        </div>
                        <div className="mt-1 text-sm text-slate-600">
                          {r.distance_miles} miles{r.drive_minutes != null && ` · about ${r.drive_minutes} min drive`}{(r.dispatch_postcode ?? r.base_postcode) && ` · ${r.dispatch_postcode ?? r.base_postcode}`}
                          {r.available_until && ` · available until ${fmtDate(r.available_until)}`}
                        </div>
                        <div className="mt-2 text-sm">
                          <span className="font-medium">{r.duty_contact_name ?? 'Duty contact'}</span>
                          {r.duty_phone && <> · <a className="font-medium text-brand-700 hover:underline" href={`tel:${r.duty_phone}`}>{r.duty_phone}</a></>}
                          {r.backup_phone && <> · backup <a className="text-brand-700 hover:underline" href={`tel:${r.backup_phone}`}>{r.backup_phone}</a></>}
                        </div>
                        {r.filter_ids.length > 0 && <div className="mt-1 text-xs text-slate-500">{[...new Set(r.filter_ids.map(filterName).filter(Boolean))].join(' · ')}</div>}
                        {isStaff && r.service_restrictions && <div className="mt-1 text-xs text-amber-700">Restrictions: {r.service_restrictions}</div>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="ghost" onClick={() => openChecks(r)}>Checks</Button>
                        {!accepted && !closed && <>
                          <Button variant="secondary" onClick={() => record(r, 'no_answer')}>No answer</Button>
                          <Button variant="secondary" onClick={() => record(r, 'unavailable')}>Unavailable</Button>
                          <Button onClick={() => accept(r)}>Accepted</Button>
                        </>}
                        {isAccepted && !closed && <Button onClick={() => createCallout(r)}>Create callout</Button>}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </>
      )}

      <Modal open={!!checksFor} onClose={() => setChecksFor(null)} title={`Checks · ${checksFor?.company_name ?? ''}`}>
        {!checks ? <p className="text-sm text-slate-500">Loading…</p> : (
          <>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Approved job types</h3>
              {checks.approvals.length === 0 ? <p className="text-sm text-slate-500">None.</p> : (
                <ul className="space-y-1 text-sm">{checks.approvals.map((a, i) => <li key={i}>{a.job_type} · {a.no_end_date ? 'no end date' : `until ${fmtDate(a.valid_until)}`}</li>)}</ul>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Documents</h3>
              {checks.evidence.length === 0 ? <p className="text-sm text-slate-500">None submitted.</p> : (
                <ul className="space-y-1 text-sm">{checks.evidence.map((e, i) => <li key={i}>{e.title ?? 'Untitled'} · {e.status.replace('_', ' ')} · expires {fmtDate(e.expires)}{e.required_for_work && ' · required'}</li>)}</ul>
              )}
            </div>
          </>
        )}
      </Modal>
    </>
  )
}
