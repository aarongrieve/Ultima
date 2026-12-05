// Ask an operator to upload a renewed document. Mirrors the Bubble backend
// workflows request_required_document_renewal + email_outstanding_document.
import { admin, appUrl, cors, emailLayout, json, requireRpc, sendEmail } from '../_shared/util.ts'

export async function requestRenewal(evidenceId: string, createdBy?: string) {
  const db = admin()
  const { data: ev, error } = await db
    .from('evidence_submissions')
    .select('id, company_id, document_title, document_expiry_date, renewal_requested_at, operator_companies(company_name, duty_email, duty_contact_name)')
    .eq('id', evidenceId)
    .single()
  if (error || !ev) return { error: error?.message ?? 'not found' }
  if (ev.renewal_requested_at) return { ok: true, skipped: 'already requested' }

  const { data: reqRow, error: reqErr } = await db
    .from('document_requests')
    .insert({
      company_id: ev.company_id,
      replacement_for_id: ev.id,
      document_title: ev.document_title ?? 'Document renewal',
      request_key: `renewal:${ev.id}`,
      created_by: createdBy ?? null,
      email_attempt_started_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (reqErr) return { error: reqErr.message }

  // deno-lint-ignore no-explicit-any
  const company = ev.operator_companies as any
  let emailed = false
  if (company?.duty_email) {
    emailed = await sendEmail(
      company.duty_email,
      `Ultima needs an updated ${ev.document_title ?? 'document'}`,
      emailLayout(
        'Please upload your renewed document',
        `<p>Hi ${company.duty_contact_name ?? 'there'},</p>
         <p>Our records show <strong>${ev.document_title ?? 'a document'}</strong> for ${company.company_name} expires on <strong>${ev.document_expiry_date ?? 'soon'}</strong>.</p>
         <p>To keep receiving Ultima callouts, please upload the renewed version.</p>`,
        { label: 'Upload document', url: `${appUrl()}/portal/documents` },
      ),
    )
  }
  if (emailed) await db.from('document_requests').update({ emailed_at: new Date().toISOString() }).eq('id', reqRow.id)
  await db.from('evidence_submissions').update({ renewal_requested_at: new Date().toISOString() }).eq('id', ev.id)
  return { ok: true, emailed }
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
    if (!(await requireRpc(req, 'is_staff'))) return json({ error: 'not allowed' }, 403)
    const { evidence_id } = await req.json()
    const result = await requestRenewal(evidence_id)
    return json(result, 'error' in result ? 400 : 200)
  })
}
