import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Button, ErrorText, Field, Input } from '../components/ui'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'password' | 'link'>('password')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    if (mode === 'password') {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setError(error.message)
    } else {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/set-password` },
      })
      if (error) setError(error.message)
      else setSent(true)
    }
    setBusy(false)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <h1 className="text-2xl font-semibold tracking-tight">Ultima</h1>
        <p className="mt-1 text-sm text-slate-500">Sign in to the operator network</p>
        {sent ? (
          <p className="mt-6 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Check your inbox for a sign-in link.</p>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="Email">
              <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {mode === 'password' && (
              <Field label="Password">
                <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            )}
            <ErrorText error={error} />
            <Button type="submit" disabled={busy} className="w-full">
              {mode === 'password' ? 'Sign in' : 'Email me a sign-in link'}
            </Button>
            <button type="button" onClick={() => setMode(mode === 'password' ? 'link' : 'password')} className="w-full text-center text-sm text-brand-700 hover:underline">
              {mode === 'password' ? 'Forgot password or first time here? Get a sign-in link' : 'Sign in with a password instead'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
