// Staff invite another admin or a dispatcher.
import { admin, appUrl, cors, json, requireRpc } from '../_shared/util.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (!(await requireRpc(req, 'is_staff'))) return json({ error: 'Only Ultima staff can send invites' }, 403)

  const { email, account_role } = await req.json()
  const addr = String(email ?? '').trim().toLowerCase()
  if (!addr || !['admin', 'super_admin', 'dispatcher'].includes(account_role)) return json({ error: 'email and a valid role are required' }, 400)
  const db = admin()
  const isStaff = account_role !== 'dispatcher'

  const { data: existing } = await db.from('profiles').select('id').eq('email', addr).maybeSingle()
  let userId = existing?.id as string | undefined
  if (!userId) {
    const { data, error } = await db.auth.admin.inviteUserByEmail(addr, { redirectTo: `${appUrl()}/set-password` })
    if (error) return json({ error: error.message }, 400)
    userId = data.user?.id
  }
  const { error } = await db.from('profiles').update({ account_role, ultima_admin: isStaff, dispatcher_access_revoked: false }).eq('id', userId!)
  if (error) return json({ error: error.message }, 400)
  return json({ ok: true })
})
