// Staff invite someone from an operator company to the portal.
import { admin, appUrl, cors, json, requireRpc } from '../_shared/util.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (!(await requireRpc(req, 'is_staff'))) return json({ error: 'Only Ultima staff can send invites' }, 403)

  const { company_id, email, company_admin } = await req.json()
  const addr = String(email ?? '').trim().toLowerCase()
  if (!company_id || !addr) return json({ error: 'company_id and email are required' }, 400)
  const db = admin()

  const { data: membership, error } = await db
    .from('operator_memberships')
    .insert({ company_id, invitation_email: addr, invitation_sent_at: new Date().toISOString(), company_admin: Boolean(company_admin) })
    .select('id')
    .single()
  if (error) return json({ error: error.message }, 400)
  await db.from('operator_companies').update({ portal_invitation_id: membership.id }).eq('id', company_id)

  // Existing user: link them now. New user: the handle_new_user trigger links them on creation.
  const { data: existing } = await db.from('profiles').select('id').eq('email', addr).maybeSingle()
  if (existing) {
    await db.from('operator_memberships').update({ member_id: existing.id }).eq('id', membership.id)
    await db.from('profiles').update({ current_membership_id: membership.id }).eq('id', existing.id)
    const { error: linkErr } = await db.auth.signInWithOtp({ email: addr, options: { emailRedirectTo: `${appUrl()}/set-password`, shouldCreateUser: false } })
    if (linkErr) return json({ error: linkErr.message }, 400)
  } else {
    const { error: invErr } = await db.auth.admin.inviteUserByEmail(addr, { redirectTo: `${appUrl()}/set-password` })
    if (invErr) return json({ error: invErr.message }, 400)
  }
  return json({ ok: true })
})
