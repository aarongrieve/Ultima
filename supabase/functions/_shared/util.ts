import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}

/** Service-role client: bypasses RLS. Only use after checking the caller. */
export function admin(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
}

/** Client acting as the caller, so RLS and is_staff() apply. */
export function asCaller(req: Request): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
}

export async function requireRpc(req: Request, fn: 'is_staff' | 'can_dispatch') {
  const { data } = await asCaller(req).rpc(fn)
  return data === true
}

export const appUrl = () => Deno.env.get('APP_URL') ?? 'http://localhost:5173'

/** Send an email with Resend. Returns false (and logs) if it fails or isn't configured. */
export async function sendEmail(to: string, subject: string, html: string) {
  const key = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('EMAIL_FROM') ?? 'Ultima <onboarding@resend.dev>'
  if (!key) {
    console.warn('RESEND_API_KEY not set; email not sent', { to, subject })
    return false
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, html }),
  })
  if (!res.ok) console.error('Resend error', res.status, await res.text())
  return res.ok
}

export function emailLayout(title: string, body: string, cta?: { label: string; url: string }) {
  return `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#0f1b2d">
  <h2 style="margin:0 0 12px">${title}</h2>
  <div style="font-size:15px;line-height:1.5">${body}</div>
  ${cta ? `<p style="margin:24px 0"><a href="${cta.url}" style="background:#1959c2;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${cta.label}</a></p>` : ''}
  <p style="font-size:12px;color:#64748b;margin-top:32px">Ultima operator network</p>
</div>`
}
