import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Button, ErrorText, Field, Input } from '../components/ui'

export default function SetPassword() {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    // Arriving here from an invite link means the invitation was accepted.
    supabase.rpc('accept_invitation')
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) setError(error.message)
    else navigate('/', { replace: true })
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-xl">
        <h1 className="text-xl font-semibold">Set your password</h1>
        <p className="text-sm text-slate-500">Choose a password for next time, or skip and keep using email links.</p>
        <Field label="New password">
          <Input type="password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" disabled={busy} className="w-full">Save password</Button>
        <button type="button" className="w-full text-sm text-slate-500 hover:underline" onClick={() => navigate('/', { replace: true })}>Skip for now</button>
      </form>
    </div>
  )
}
