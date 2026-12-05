// Daily job, run by pg_cron (see migration 20261205000003). Two reminders:
//  1. Renewal requests for required documents expiring within 30 days.
//  2. A nudge to company duty emails whose details haven't been confirmed in 90 days
//     (the Bubble "Send duty email update reminder" workflow). At most once every 30 days per company.
import { admin, appUrl, emailLayout, json, sendEmail } from '../_shared/util.ts'
import { requestRenewal } from '../request-renewal/index.ts'

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET')
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ error: 'forbidden' }, 403)
  const db = admin()
  const today = new Date()
  const in30 = new Date(today.getTime() + 30 * 86_400_000).toISOString().slice(0, 10)

  const { data: expiring } = await db
    .from('evidence_submissions')
    .select('id')
    .eq('review_status', 'approved')
    .eq('required_for_work', true)
    .is('renewal_requested_at', null)
    .lte('document_expiry_date', in30)
  let renewals = 0
  for (const e of expiring ?? []) {
    const r = await requestRenewal(e.id)
    if ('ok' in r) renewals++
  }

  const staleBefore = new Date(today.getTime() - 90 * 86_400_000).toISOString()
  const remindedBefore = new Date(today.getTime() - 30 * 86_400_000).toISOString()
  const { data: stale } = await db
    .from('operator_companies')
    .select('id, company_name, duty_email, duty_contact_name, duty_reminder_sent_at')
    .eq('archived', false)
    .not('duty_email', 'is', null)
    .or(`profile_last_confirmed_at.is.null,profile_last_confirmed_at.lt.${staleBefore}`)
    .or(`duty_reminder_sent_at.is.null,duty_reminder_sent_at.lt.${remindedBefore}`)
    .limit(90) // Resend free tier: 100 emails/day
  let reminders = 0
  for (const c of stale ?? []) {
    const ok = await sendEmail(
      c.duty_email,
      'Please confirm your Ultima duty details',
      emailLayout(
        'Are your duty details still right?',
        `<p>Hi ${c.duty_contact_name ?? 'there'},</p><p>Please take a minute to check the duty contact, phone number and availability we hold for <strong>${c.company_name}</strong>, so we call the right person when there's a job near you.</p>`,
        { label: 'Check my details', url: `${appUrl()}/portal` },
      ),
    )
    if (ok) {
      reminders++
      await db.from('operator_companies').update({ duty_reminder_sent_at: new Date().toISOString() }).eq('id', c.id)
    }
  }
  return json({ renewals, reminders })
})
