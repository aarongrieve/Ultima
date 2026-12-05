/** Small fetch wrapper for the Ultima API (same origin, session cookie). */
export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'ultima',
      ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  })
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status)
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = { ok: true }>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T = { ok: true }>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T = { ok: true }>(path: string) => request<T>('DELETE', path),
}

export const fileUrl = (evidenceId: string) => `/api/files/${evidenceId}`

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))
