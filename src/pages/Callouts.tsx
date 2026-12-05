import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../lib/api'
import type { Callout, CalloutStatus, JobType } from '../lib/types'
import { calloutLabel } from '../lib/types'
import { fmtDateTime } from '../lib/format'
import { CalloutBadge } from '../components/badges'
import { Button, Empty, ErrorText, Field, Input, Modal, PageHeader, Select, Textarea } from '../components/ui'

export default function Callouts() {
  const [rows, setRows] = useState<Callout[]>([])
  const [jobTypes, setJobTypes] = useState<JobType[]>([])
  const [status, setStatus] = useState<CalloutStatus | ''>('')
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ job_reference: '', job_postcode: '', job_type_id: '' })
  const [escalating, setEscalating] = useState<Callout | null>(null)
  const [note, setNote] = useState('')

  async function load() {
    try {
      setRows(await api.get<Callout[]>(`/dispatch/callouts${status ? `?status=${status}` : ''}`))
    } catch (e) {
      setError(errMsg(e))
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [status])
  useEffect(() => {
    api.get<JobType[]>('/job-types').then((j) => setJobTypes(j.filter((x) => !x.archived)))
  }, [])

  async function create() {
    setError(null)
    try {
      await api.post('/dispatch/callouts', { job_reference: form.job_reference || null, job_postcode: form.job_postcode, job_type_id: form.job_type_id || null })
    } catch (e) {
      return setError(errMsg(e))
    }
    setCreating(false)
    setForm({ job_reference: '', job_postcode: '', job_type_id: '' })
    load()
  }

  async function escalate() {
    if (!escalating) return
    try {
      await api.post(`/dispatch/callouts/${escalating.id}/escalate`, { note })
    } catch (e) {
      return setError(errMsg(e))
    }
    setEscalating(null)
    setNote('')
    load()
  }

  return (
    <>
      <PageHeader title="Callouts" subtitle="Jobs that need an operator" actions={<Button onClick={() => setCreating(true)}>New callout</Button>} />
      <div className="mb-4 w-56">
        <Select value={status} onChange={(e) => setStatus(e.target.value as CalloutStatus | '')}>
          <option value="">All statuses</option>
          {Object.entries(calloutLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </div>
      <ErrorText error={error} />
      {rows.length === 0 ? <Empty>No callouts yet.</Empty> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Reference</th><th className="px-4 py-3">Postcode</th><th className="px-4 py-3">Job type</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Operator</th><th className="px-4 py-3">Created</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-medium">{c.job_reference ?? '—'}</td>
                  <td className="px-4 py-3">{c.job_postcode}</td>
                  <td className="px-4 py-3">{c.job_type_name ?? '—'}</td>
                  <td className="px-4 py-3"><CalloutBadge value={c.status} />{c.escalation_note && <div className="mt-1 text-xs text-red-600">{c.escalation_note}</div>}</td>
                  <td className="px-4 py-3">{c.assigned_company_name ? <>{c.assigned_company_name}<div className="text-xs text-slate-500">{c.assigned_company_phone}</div></> : '—'}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{fmtDateTime(c.created_at)}</td>
                  <td className="px-4 py-3 text-right">
                    {c.status !== 'assigned' && <Link className="mr-3 text-xs text-brand-700 hover:underline" to={`/dispatch?postcode=${encodeURIComponent(c.job_postcode ?? '')}`}>Find operator</Link>}
                    {c.status !== 'escalated' && <button className="text-xs text-red-600 hover:underline" onClick={() => setEscalating(c)}>Escalate</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="New callout" footer={<Button onClick={create} disabled={!form.job_postcode}>Create</Button>}>
        <Field label="Job reference"><Input value={form.job_reference} onChange={(e) => setForm({ ...form, job_reference: e.target.value })} /></Field>
        <Field label="Job postcode"><Input value={form.job_postcode} onChange={(e) => setForm({ ...form, job_postcode: e.target.value })} /></Field>
        <Field label="Job type">
          <Select value={form.job_type_id} onChange={(e) => setForm({ ...form, job_type_id: e.target.value })}>
            <option value="">Not set</option>
            {jobTypes.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
          </Select>
        </Field>
      </Modal>

      <Modal open={!!escalating} onClose={() => setEscalating(null)} title="Escalate callout" footer={<Button variant="danger" onClick={escalate}>Escalate</Button>}>
        <Field label="What's the problem?"><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </Modal>
    </>
  )
}
