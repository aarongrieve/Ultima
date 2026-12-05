import { useEffect, useState } from 'react'
import { api, errMsg } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { AccountRole } from '../../lib/types'
import { roleLabel } from '../../lib/types'
import { fmtDate } from '../../lib/format'
import { Badge, Button, Card, ErrorText, Field, Input, PageHeader, Select } from '../../components/ui'

interface UserRow {
  id: string
  email: string
  account_role: AccountRole | null
  ultima_admin: boolean
  dispatcher_access_revoked: boolean
  current_membership_id: string | null
  disabled: boolean
  last_sign_in_at: string | null
  created_at: string
}

export default function Users() {
  const { me } = useAuth()
  const [users, setUsers] = useState<UserRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AccountRole>('dispatcher')
  const [notice, setNotice] = useState<string | null>(null)

  async function load() {
    try {
      setUsers(await api.get<UserRow[]>('/admin/users'))
    } catch (e) {
      setError(errMsg(e))
    }
  }
  useEffect(() => { load() }, [])

  async function update(id: string, patch: Record<string, unknown>) {
    try {
      await api.patch(`/admin/users/${id}`, patch)
      setError(null)
      load()
    } catch (e) {
      setError(errMsg(e))
    }
  }

  async function invite() {
    setNotice(null)
    try {
      const res = await api.post<{ ok: true; devLink?: string }>('/admin/users/invite', { email, account_role: role })
      setNotice(res.devLink ? `Invite link (dev): ${res.devLink}` : `Invite sent to ${email}`)
      setEmail('')
      load()
    } catch (e) {
      setError(errMsg(e))
    }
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
        {notice && <p className="mt-3 break-all text-sm text-emerald-700">{notice}</p>}
        <p className="mt-3 text-xs text-slate-500">Operators are invited from their company page, so their login is linked to the right company.</p>
      </Card>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Access</th><th className="px-4 py-3">Last signed in</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => {
              const self = u.id === me?.id
              return (
                <tr key={u.id} className={u.disabled ? 'opacity-50' : ''}>
                  <td className="px-4 py-3">{u.email}{u.current_membership_id && <span className="ml-2"><Badge tone="blue">Operator portal</Badge></span>}{self && <span className="ml-2 text-xs text-slate-400">(you)</span>}</td>
                  <td className="px-4 py-3">
                    <Select disabled={self} value={u.account_role ?? ''} onChange={(e) => update(u.id, { account_role: e.target.value || null })} className="w-40">
                      <option value="">No role</option>
                      {Object.entries(roleLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  </td>
                  <td className="space-x-3 px-4 py-3 text-xs">
                    {u.ultima_admin && <Badge tone="green">Staff</Badge>}
                    {u.account_role === 'dispatcher' && (
                      <button className={`hover:underline ${u.dispatcher_access_revoked ? 'text-emerald-700' : 'text-red-600'}`} onClick={() => update(u.id, { dispatcher_access_revoked: !u.dispatcher_access_revoked })}>
                        {u.dispatcher_access_revoked ? 'Restore dispatch access' : 'Revoke dispatch access'}
                      </button>
                    )}
                    {!self && <button className="text-slate-600 hover:underline" onClick={() => update(u.id, { disabled: !u.disabled })}>{u.disabled ? 'Enable login' : 'Disable login'}</button>}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{u.last_sign_in_at ? fmtDate(u.last_sign_in_at) : 'Never'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
