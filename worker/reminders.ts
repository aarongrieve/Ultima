import { addDays, emailLayout, now, sendEmail, uuid, type Env } from './lib'

/** Ask an operator to upload a renewed document (Bubble: request_required_document_renewal + email_outstanding_document). */
export async function requestRenewal(env: Env, evidenceId: string, createdBy: string | null = null) {
  const db = env.DB
  const ev = await db.prepare(
    `SELECT e.id, e.company_id, e.document_title, e.document_expiry_date, e.renewal_requested_at, c.company_name, c.duty_email, c.duty_contact_name
     FROM evidence_submissions e JOIN operator_companies c ON c.id = e.company_id WHERE e.id = ?`,
  ).bind(evidenceId).first<{ id: string; company_id: string; document_title: string | null; document_expiry_date: string | null; renewal_requested_at: string | null; company_name: string; duty_email: string | null; duty_contact_name: string | null }>()
  if (!ev) return { error: 'Document not found' }
  if (ev.renewal_requested_at) return { ok: true, skipped: 'already requested' }

  const requestId = uuid()
  await db.prepare(
    `INSERT OR IGNORE INTO document_requests (id, company_id, replacement_for_id, document_title, request_key, created_by, email_attempt_started_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(requestId, ev.company_id, ev.id, ev.document_title ?? 'Document renewal', `renewal:${ev.id}`, createdBy, now()).run()

  let emailed = false
  if (ev.duty_email) {
    emailed = await sendEmail(
      env,
      ev.duty_email,
      `Ultima needs an updated ${ev.document_title ?? 'document'}`,
      emailLayout(
        'Please upload your renewed document',
        [
          `Hi ${ev.duty_contact_name ?? 'there'},`,
          `Our records show ${ev.document_title ?? 'a document'} for ${ev.company_name} expires on ${ev.document_expiry_date ?? 'soon'}.`,
          'To keep receiving Ultima callouts, please upload the renewed version.',
        ],
        { label: 'Upload document', url: `${env.APP_URL}/portal/documents` },
      ),
    )
  }
  await db.batch([
    ...(emailed ? [db.prepare(`UPDATE document_requests SET emailed_at = ? WHERE request_key = ?`).bind(now(), `renewal:${ev.id}`)] : []),
    db.prepare(`UPDATE evidence_submissions SET renewal_requested_at = ? WHERE id = ?`).bind(now(), ev.id),
  ])
  return { ok: true, emailed }
}

/** Daily job (Cron Trigger). Renewal requests for required documents expiring within 30 days,
 *  and a nudge to duty emails not confirmed in 90 days (at most every 30 days per company). */
export async function runDailyReminders(env: Env) {
  const db = env.DB
  const in30 = addDays(30).slice(0, 10)
  const expiring = await db.prepare(
    `SELECT id FROM evidence_submissions WHERE review_status = 'approved' AND required_for_work = 1 AND renewal_requested_at IS NULL AND document_expiry_date <= ?`,
  ).bind(in30).all<{ id: string }>()
  let renewals = 0
  for (const e of expiring.results) if ('ok' in (await requestRenewal(env, e.id))) renewals++

  const stale = await db.prepare(
    `SELECT id, company_name, duty_email, duty_contact_name FROM operator_companies
     WHERE archived = 0 AND duty_email IS NOT NULL
       AND (profile_last_confirmed_at IS NULL OR profile_last_confirmed_at < ?)
       AND (duty_reminder_sent_at IS NULL OR duty_reminder_sent_at < ?)
     LIMIT ?`,
  ).bind(addDays(-90), addDays(-30), Math.max(0, 90 - renewals)) // Resend free tier: 100 emails a day
    .all<{ id: string; company_name: string; duty_email: string; duty_contact_name: string | null }>()
  let reminders = 0
  for (const co of stale.results) {
    const ok = await sendEmail(
      env,
      co.duty_email,
      'Please confirm your Ultima duty details',
      emailLayout(
        'Are your duty details still right?',
        [`Hi ${co.duty_contact_name ?? 'there'},`, `Please take a minute to check the duty contact, phone number and availability we hold for ${co.company_name}, so we call the right person when there's a job near you.`],
        { label: 'Check my details', url: `${env.APP_URL}/portal` },
      ),
    )
    if (ok) {
      reminders++
      await db.prepare(`UPDATE operator_companies SET duty_reminder_sent_at = ? WHERE id = ?`).bind(now(), co.id).run()
    }
  }
  console.log('daily reminders', { renewals, reminders })
  return { renewals, reminders }
}
