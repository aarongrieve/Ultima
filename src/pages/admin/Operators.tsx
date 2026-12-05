import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import type { Availability, OperatorCompany, OperatorFilter, OperatorRank } from '../../lib/types'
import { availabilityLabel, rankLabel } from '../../lib/types'
import { daysUntil, fmtDate } from '../../lib/format'
import { AvailabilityBadge, RankBadge } from '../../components/badges'
import { Button, Card, Empty, ErrorText, Input, PageHeader, Select } from '../../components/ui'

type Row = Pick<OperatorCompany,
  'id' | 'company_name' | 'archived' | 'availability' | 'rank' | 'duty_contact_name' | 'duty_phone' | 'duty_email' |
  'base_postcode' | 'dispatch_postcode' | 'dispatch_latitude' | 'profile_last_confirmed_at' | 'legacy_member_numbers' | 'company_filters'>

export default function Operators() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [rows, setRows] = useState<Row[]>([])
  const [filters, setFilters] = useState<OperatorFilter[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const q = params.get('q') ?? ''
  const availability = (params.get('availability') ?? '') as Availability | ''
  const rank = (params.get('rank') ?? '') as OperatorRank | ''
  const tag = params.get('tag') ?? ''
  const area = params.get('area') ?? ''
  const showArchived = params.get('archived') === '1'
  const missing = params.get('missing') === 'location'
  const stale = params.get('stale') === '1'

  function set(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  useEffect(() => {
    Promise.all([
      supabase
        .from('operator_companies')
        .select('id, company_name, archived, availability, rank, duty_contact_name, duty_phone, duty_email, base_postcode, dispatch_postcode, dispatch_latitude, profile_last_confirmed_at, legacy_member_numbers, company_filters(filter_id, link)')
        .order('company_name'),
      supabase.from('operator_filters').select('*').eq('archived', false).order('category').order('name'),
    ]).then(([c, f]) => {
      if (c.error) setError(c.error.message)
      setRows((c.data as Row[]) ?? [])
      setFilters((f.data as OperatorFilter[]) ?? [])
      setLoading(false)
    })
  }, [])

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const areaNeedle = area.trim().toUpperCase().replace(/\s+/g, '')
    return rows.filter((r) => {
      if (r.archived !== showArchived) return false
      if (availability && r.availability !== availability) return false
      if (rank && r.rank !== rank) return false
      if (tag && !r.company_filters?.some((cf) => cf.filter_id === tag)) return false
      if (missing && r.dispatch_latitude != null) return false
      if (stale) {
        const d = daysUntil(r.profile_last_confirmed_at)
        if (d != null && d > -90) return false
      }
      if (areaNeedle) {
        const pc = (r.dispatch_postcode ?? r.base_postcode ?? '').toUpperCase().replace(/\s+/g, '')
        if (!pc.startsWith(areaNeedle)) return false
      }
      if (needle) {
        const hay = [r.company_name, r.duty_contact_name, r.duty_email, r.duty_phone, r.base_postcode, ...(r.legacy_member_numbers ?? [])]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [rows, q, availability, rank, tag, area, showArchived, missing, stale])

  const filterName = (id: string) => filters.find((f) => f.id === id)?.name

  async function addOperator() {
    const name = window.prompt('Company name')
    if (!name?.trim()) return
    const { data, error } = await supabase.from('operator_companies').insert({ company_name: name.trim() }).select('id').single()
    if (error) setError(error.message)
    else navigate(`/operators/${data.id}`)
  }

  return (
    <>
      <PageHeader
        title="Operators"
        subtitle={loading ? 'Loading…' : `${visible.length} of ${rows.filter((r) => r.archived === showArchived).length} ${showArchived ? 'archived' : 'active'} companies`}
        actions={<Button onClick={addOperator}>Add operator</Button>}
      />
      <Card className="mb-4">
        <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-6">
          <Input placeholder="Search name, contact, phone, member no." value={q} onChange={(e) => set('q', e.target.value)} className="lg:col-span-2" />
          <Input placeholder="Postcode area, e.g. OX4" value={area} onChange={(e) => set('area', e.target.value)} />
          <Select value={availability} onChange={(e) => set('availability', e.target.value)}>
            <option value="">Any availability</option>
            {Object.entries(availabilityLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Select value={rank} onChange={(e) => set('rank', e.target.value)}>
            <option value="">Any rank</option>
            {Object.entries(rankLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Select value={tag} onChange={(e) => set('tag', e.target.value)}>
            <option value="">Any service</option>
            {filters.map((f) => <option key={f.id} value={f.id}>{f.category} · {f.name}</option>)}
          </Select>
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-600">
          <label className="flex items-center gap-2"><input type="checkbox" checked={showArchived} onChange={(e) => set('archived', e.target.checked ? '1' : '')} /> Show archived</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={missing} onChange={(e) => set('missing', e.target.checked ? 'location' : '')} /> Missing dispatch location</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={stale} onChange={(e) => set('stale', e.target.checked ? '1' : '')} /> Not confirmed in 90 days</label>
        </div>
      </Card>
      <ErrorText error={error} />
      {!loading && visible.length === 0 ? (
        <Empty>No operators match these filters.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Company</th>
                <th className="px-4 py-3">Duty contact</th>
                <th className="px-4 py-3">Postcode</th>
                <th className="px-4 py-3">Availability</th>
                <th className="px-4 py-3">Rank</th>
                <th className="px-4 py-3">Services</th>
                <th className="px-4 py-3">Confirmed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium"><Link to={`/operators/${r.id}`} className="text-brand-700 hover:underline">{r.company_name}</Link></td>
                  <td className="px-4 py-3">
                    <div>{r.duty_contact_name ?? '—'}</div>
                    {r.duty_phone && <a href={`tel:${r.duty_phone}`} className="text-xs text-slate-500 hover:underline">{r.duty_phone}</a>}
                  </td>
                  <td className="px-4 py-3">{r.dispatch_postcode ?? r.base_postcode ?? '—'}{r.dispatch_latitude == null && <span className="ml-1 text-xs text-amber-600">no location</span>}</td>
                  <td className="px-4 py-3"><AvailabilityBadge value={r.availability} /></td>
                  <td className="px-4 py-3"><RankBadge value={r.rank} /></td>
                  <td className="max-w-xs px-4 py-3 text-xs text-slate-500">{[...new Set(r.company_filters?.map((cf) => filterName(cf.filter_id)).filter(Boolean))].slice(0, 3).join(', ')}{(r.company_filters?.length ?? 0) > 3 && '…'}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(r.profile_last_confirmed_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
