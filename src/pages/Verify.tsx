import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, errMsg } from '../lib/api'
import { useAuth } from '../lib/auth'

// Email links land here; the token is exchanged with a POST so that email
// scanners that pre-open links can't use it up.
export default function Verify() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { refresh } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    api
      .post('/auth/verify', { token: params.get('token') ?? '' })
      .then(async () => {
        await refresh()
        navigate('/', { replace: true })
      })
      .catch((e) => setError(errMsg(e)))
  }, [params, navigate, refresh])

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 text-center shadow-xl">
        {error ? (
          <>
            <p className="text-sm text-red-700">{error}</p>
            <a href="/" className="mt-4 inline-block text-sm text-brand-700 hover:underline">Back to sign in</a>
          </>
        ) : (
          <p className="text-sm text-slate-500">Signing you in…</p>
        )}
      </div>
    </div>
  )
}
