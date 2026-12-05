import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { Evidence } from '../../lib/types'
import { daysUntil, fmtDate } from '../../lib/format'
import { ReviewBadge } from '../../components/badges'
import { openEvidence } from '../admin/DocumentReview'
import { Button, Card, Empty, ErrorText, Field, Input, Modal, PageHeader, Textarea } from '../../components/ui'

interface DocRequest { id: string; document_title: string; requested_job_type: string | null; created_at: string; submitted_at: string | null; cancelled_at: string | null }

export default function MyDocuments() {
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [docs, setDocs] = useState<Evidence[]>([])
  const [requests, setRequests] = useState<DocRequest[]>([])
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState<{ requestId?: string; title: string } | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [expiry, setExpiry] = useState('')
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    const { data: co } = await supabase.rpc('my_company')
    const cid = (co as { id: string } | null)?.id ?? null
    setCompanyId(cid)
    if (!cid) return
    const [d, r] = await Promise.all([
      supabase.from('evidence_submissions').select('*').eq('company_id', cid).order('created_at', { ascending: false }),
      supabase.from('document_requests').select('*').eq('company_id', cid).is('submitted_at', null).is('cancelled_at', null).order('created_at'),
    ])
    setDocs((d.data as Evidence[]) ?? [])
    setRequests((r.data as DocRequest[]) ?? [])
  }
  useEffect(() => { load() }, [])

  async function submit() {
    if (!companyId || !file || !uploading) return
    setBusy(true)
    setError(null)
    const path = `${companyId}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`
    const up = await supabase.storage.from('evidence').upload(path, file)
    if (up.error) {
      setBusy(false)
      return setError(up.error.message)
    }
    const uid = (await supabase.auth.getUser()).data.user?.id
    const { error } = await supabase.from('evidence_submissions').insert({
      company_id: companyId,
      document_request_id: uploading.requestId ?? null,
      document_title: uploading.title,
      evidence_summary: summary || null,
      file_path: path,
      document_expiry_date: expiry || null,
      required_for_work: Boolean(uploading.requestId),
      review_status: 'in_review',
      submitted_at: new Date().toISOString(),
      submitted_by: uid,
    })
    setBusy(false)
    if (error) return setError(error.message)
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
        <Card className="mb-6 border-amber-300 bg-amber-50">
          <h2 className="mb-3 font-semibold text-amber-900">Ultima has asked for</h2>
          <ul className="space-y-2">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span><strong>{r.document_title}</strong>{r.requested_job_type && ` · for ${r.requested_job_type}`} · requested {fmtDate(r.created_at)}</span>
                <Button onClick={() => setUploading({ requestId: r.id, title: r.document_title })}>Upload</Button>
              </li>
            ))}
          </ul>
        </Card>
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
                {(d.file_path || d.legacy_file_url) && <Button variant="secondary" onClick={() => openEvidence(d)}>View</Button>}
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
