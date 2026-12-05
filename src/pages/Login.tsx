import { useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { Button, ErrorText, Field, Input } from '../components/ui'

export default function Login() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [devLink, setDevLink] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await api.post<{ ok: true; devLink?: string }>('/auth/link', { email })
      setDevLink(res.devLink ?? null)
      setSent(true)
    } catch (err) {
      setError(errMsg(err))
    }
    setBusy(false)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <h1 className="text-2xl font-semibold tracking-tight">Ultima</h1>
        <p className="mt-1 text-sm text-slate-500">Sign in to the operator network</p>
        {sent ? (
          <div className="mt-6 space-y-3">
            <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
              If <strong>{email}</strong> has an Ultima account, a sign-in link is on its way. It works once and expires in 20 minutes.
            </p>
            {devLink && <a className="block break-all text-xs text-brand-700 underline" href={devLink}>Development sign-in link</a>}
            <button className="text-sm text-brand-700 hover:underline" onClick={() => setSent(false)}>Use a different email</button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="Email">
              <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </Field>
            <ErrorText error={error} />
            <Button type="submit" disabled={busy} className="w-full">Email me a sign-in link</Button>
          </form>
        )}
      </div>
    </div>
  )
}
