import { useEffect, useState } from 'react'
import { api, errMsg } from '../../lib/api'
import type { Evidence } from '../../lib/types'
import { daysUntil, fmtDate } from '../../lib/format'
import { ReviewBadge } from '../../components/badges'
import { openEvidence } from '../admin/DocumentReview'
import { Button, Empty, ErrorText, Field, Input, Modal, PageHeader, Textarea } from '../../components/ui'

interface DocRequest { id: string; document_title: string; requested_job_type: string | null; created_at: string; submitted_at: string | null; cancelled_at: string | null }

export default function MyDocuments() {
  const [docs, setDocs] = useState<Evidence[]>([])
  const [requests, setRequests] = useState<DocRequest[]>([])
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState<{ requestId?: string; title: string } | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [expiry, setExpiry] = useState('')
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    try {
      const res = await api.get<{ documents: Evidence[]; requests: DocRequest[] }>('/portal/documents')
      setDocs(res.documents)
      setRequests(res.requests)
    } catch (e) {
      setError(errMsg(e))
    }
  }
  useEffect(() => { load() }, [])

  async function submit() {
    if (!file || !uploading) return
    setBusy(true)
    setError(null)
    const form = new FormData()
    form.set('file', file)
    form.set('title', uploading.title)
    if (uploading.requestId) form.set('request_id', uploading.requestId)
    if (expiry) form.set('expiry', expiry)
    if (summary) form.set('summary', summary)
    try {
      await api.post('/portal/documents', form)
    } catch (e) {
      setBusy(false)
      return setError(errMsg(e))
    }
    setBusy(false)
    setUploading(null)
    setFile(null)
    setExpiry('')
    setSummary('')
    load()
  }

  return (
    <>
      <PageHeader title="My documents" subtitle="Insurance, licences and certificates Ultima needs to keep on file" actions={<Button onClick={() => setUploading({ title: '' })}>Upload a document</Button>} />
      <ErrorText error={error} />
      {requests.length > 0 && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-amber-900">Ultima has asked for</h2>
          <ul className="space-y-2">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span><strong>{r.document_title}</strong>{r.requested_job_type && ` · for ${r.requested_job_type}`} · requested {fmtDate(r.created_at)}</span>
                <Button onClick={() => setUploading({ requestId: r.id, title: r.document_title })}>Upload</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {docs.length === 0 ? <Empty>You haven't uploaded any documents yet.</Empty> : (
        <div className="space-y-3">
          {docs.map((d) => {
            const days = daysUntil(d.document_expiry_date)
            return (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div>
                  <div className="flex items-center gap-2"><span className="font-medium">{d.document_title ?? 'Untitled'}</span><ReviewBadge value={d.review_status} /></div>
                  <div className={`mt-1 text-sm ${days != null && days < 30 ? 'text-red-600' : 'text-slate-500'}`}>Expires {fmtDate(d.document_expiry_date)}</div>
                  {d.review_status === 'rejected' && d.review_reason && <div className="mt-1 text-sm text-red-600">Not accepted: {d.review_reason}</div>}
                </div>
                {(d.file_key || d.legacy_file_url) && <Button variant="secondary" onClick={() => openEvidence(d)}>View</Button>}
              </div>
            )
          })}
        </div>
      )}

      <Modal open={!!uploading} onClose={() => setUploading(null)} title="Upload a document" footer={<Button onClick={submit} disabled={busy || !file || !uploading?.title}>{busy ? 'Uploading…' : 'Submit for review'}</Button>}>
        <Field label="What is it?"><Input value={uploading?.title ?? ''} disabled={Boolean(uploading?.requestId)} placeholder="e.g. Public liability insurance" onChange={(e) => setUploading((u) => u && { ...u, title: e.target.value })} /></Field>
        <Field label="Expiry date"><Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
        <Field label="File"><input type="file" accept=".pdf,image/*,.doc,.docx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></Field>
        <Field label="Notes (optional)"><Textarea value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
      </Modal>
    </>
  )
}
