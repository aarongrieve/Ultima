import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { AccountRole, Profile } from '../../lib/types'
import { roleLabel } from '../../lib/types'
import { fmtDate } from '../../lib/format'
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select } from '../../components/ui'

export default function Users() {
  const [users, setUsers] = useState<Profile[]>([])
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AccountRole>('dispatcher')
  const [notice, setNotice] = useState<string | null>(null)

  async function load() {
    const { data, error } = await supabase.from('profiles').select('*').order('email')
    if (error) setError(error.message)
    setUsers((data as Profile[]) ?? [])
  }
  useEffect(() => { load() }, [])

  async function update(id: string, patch: Partial<Profile>) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', id)
    if (error) setError(error.message)
    else load()
  }

  async function invite() {
    setNotice(null)
    const { data, error } = await supabase.functions.invoke('invite-staff', { body: { email, account_role: role } })
    if (error || data?.error) return setError(data?.error ?? error?.message ?? 'Invite failed')
    setNotice(`Invite sent to ${email}`)
    setEmail('')
    load()
  }

  return (
    <>
      <PageHeader title="Users" subtitle="Ultima staff, dispatchers and operator logins" />
      <ErrorText error={error} />
      <Card className="mb-6">
        <h2 className="mb-3 font-semibold">Invite staff or a dispatcher</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1"><Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field></div>
          <Field label="Role">
            <Select value={role} onChange={(e) => setRole(e.target.value as AccountRole)}>
              <option value="dispatcher">Dispatcher</option>
              <option value="admin">Admin</option>
              <option value="super_admin">Super admin</option>
            </Select>
          </Field>
          <Button onClick={invite} disabled={!email}>Send invite</Button>
        </div>
        {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
        <p className="mt-3 text-xs text-slate-500">Operators are invited from their company page, so their login is linked to the right company.</p>
      </Card>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Access</th><th className="px-4 py-3">Joined</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-3">{u.email}{u.current_membership_id && <span className="ml-2"><Badge tone="blue">Operator portal</Badge></span>}</td>
                <td className="px-4 py-3">
                  <Select value={u.account_role ?? ''} onChange={(e) => update(u.id, { account_role: (e.target.value || null) as AccountRole | null, ultima_admin: ['admin', 'super_admin'].includes(e.target.value) })} className="w-40">
                    <option value="">No role</option>
                    {Object.entries(roleLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                </td>
                <td className="px-4 py-3">
                  {u.account_role === 'dispatcher' && (
                    <button className={`text-xs hover:underline ${u.dispatcher_access_revoked ? 'text-emerald-700' : 'text-red-600'}`} onClick={() => update(u.id, { dispatcher_access_revoked: !u.dispatcher_access_revoked })}>
                      {u.dispatcher_access_revoked ? 'Restore dispatch access' : 'Revoke dispatch access'}
                    </button>
                  )}
                  {u.ultima_admin && <Badge tone="green">Staff</Badge>}
                </td>
                <td className="px-4 py-3 text-xs text-slate-500">{fmtDate(u.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
