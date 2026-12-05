import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, errMsg, fileUrl } from '../../lib/api'
import type { Evidence } from '../../lib/types'
import { daysUntil, fmtDate } from '../../lib/format'
import { ReviewBadge } from '../../components/badges'
import { Button, Empty, ErrorText, PageHeader } from '../../components/ui'

type Tab = 'review' | 'expiring' | 'all'

export function openEvidence(e: Pick<Evidence, 'id'>) {
  window.open(fileUrl(e.id), '_blank', 'noopener')
}

export default function DocumentReview() {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) ?? 'review'
  const company = params.get('company')
  const [rows, setRows] = useState<Evidence[]>([])
  const [error, setError] = useState<string | null>(null)

  async function load() {
    try {
      const qs = new URLSearchParams({ tab, ...(company ? { company } : {}) })
      setRows(await api.get<Evidence[]>(`/admin/evidence?${qs}`))
    } catch (e) {
      setError(errMsg(e))
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [tab, company])

  async function decide(e: Evidence, approve: boolean) {
    const reason = approve ? null : window.prompt('Reason for rejecting (shown to the operator)')
    if (!approve && !reason) return
    try {
      await api.post(`/admin/evidence/${e.id}/review`, { approve, reason })
      load()
    } catch (err) {
      setError(errMsg(err))
    }
  }

  async function requestRenewal(e: Evidence) {
    try {
      await api.post(`/admin/evidence/${e.id}/renewal`)
      load()
    } catch (err) {
      setError(errMsg(err))
    }
  }

  const tabBtn = (t: Tab, label: string) => (
    <button onClick={() => { const n = new URLSearchParams(params); n.set('tab', t); setParams(n) }}
      className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === t ? 'bg-ink text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>
  )

  return (
    <>
      <PageHeader title="Document review" subtitle="Insurance, licences and certificates uploaded by operators" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tabBtn('review', 'Waiting for review')}
        {tabBtn('expiring', 'Expiring in 60 days')}
        {tabBtn('all', 'All documents')}
        {company && <Link to="/documents" className="ml-2 text-sm text-brand-700 hover:underline">Clear company filter</Link>}
      </div>
      <ErrorText error={error} />
      {rows.length === 0 ? <Empty>Nothing here right now.</Empty> : (
        <div className="space-y-3">
          {rows.map((e) => {
            const d = daysUntil(e.document_expiry_date)
            return (
              <div key={e.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="min-w-64 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{e.document_title ?? 'Untitled document'}</span>
                    <ReviewBadge value={e.review_status} />
                    {e.required_for_work && <span className="text-xs text-slate-500">Required for work</span>}
                  </div>
                  <div className="mt-1 text-sm text-slate-600">
                    <Link className="text-brand-700 hover:underline" to={`/operators/${e.company_id}`}>{e.company_name}</Link>
                    {' · '}Submitted {fmtDate(e.submitted_at)}{' · '}
                    <span className={d != null && d < 30 ? 'font-medium text-red-600' : ''}>Expires {fmtDate(e.document_expiry_date)}{d != null && ` (${d < 0 ? `${-d} days ago` : `in ${d} days`})`}</span>
                  </div>
                  {e.evidence_summary && <p className="mt-1 text-sm text-slate-500">{e.evidence_summary}</p>}
                  {e.review_reason && <p className="mt-1 text-sm text-red-600">Reason: {e.review_reason}</p>}
                </div>
                <div className="flex gap-2">
                  {(e.file_key || e.legacy_file_url) && <Button variant="secondary" onClick={() => openEvidence(e)}>Open file</Button>}
                  {e.review_status === 'in_review' && <>
                    <Button variant="danger" onClick={() => decide(e, false)}>Reject</Button>
                    <Button onClick={() => decide(e, true)}>Approve</Button>
                  </>}
                  {e.review_status === 'approved' && tab === 'expiring' && (
                    e.renewal_requested_at
                      ? <span className="self-center text-xs text-slate-500">Renewal requested {fmtDate(e.renewal_requested_at)}</span>
                      : <Button variant="secondary" onClick={() => requestRenewal(e)}>Request renewal</Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
