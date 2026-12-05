export interface Env {
  DB: D1Database
  FILES: R2Bucket
  ASSETS: Fetcher
  APP_URL: string
  EMAIL_FROM?: string
  RESEND_API_KEY?: string
  GEOAPIFY_API_KEY?: string
  /** The first super admin. This email can always request a sign-in link and is made super admin on sign-in. */
  ADMIN_EMAIL?: string
  /** "true" only in local development: sign-in links are returned in the response instead of emailed. */
  DEV_LOGIN_LINKS?: string
  /** Override for testing only; defaults to https://api.postcodes.io */
  POSTCODES_API_URL?: string
}

export const uuid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()
export const today = () => new Date().toISOString().slice(0, 10)
export const addDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

export function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function sha256(input: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const bool = (v: unknown) => (v ? 1 : 0)

/** Great-circle distance in miles. */
export function milesBetween(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 3958.8
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

export interface PostcodeResult {
  postcode: string
  outcode: string
  latitude: number
  longitude: number
}

/** UK postcode lookup via postcodes.io (free, no key). Accepts full postcodes or outcodes like "CF10". */
export async function lookupPostcode(input: string, base = 'https://api.postcodes.io'): Promise<PostcodeResult | null> {
  try {
    return await lookup(input, base)
  } catch (e) {
    console.error('postcode lookup failed', e)
    throw new PostcodeServiceError()
  }
}

export class PostcodeServiceError extends Error {
  constructor() {
    super("The postcode lookup service isn't responding. Please try again in a moment.")
  }
}

async function lookup(input: string, base: string): Promise<PostcodeResult | null> {
  const q = input.trim().toUpperCase()
  if (!q) return null
  const full = await fetch(`${base}/postcodes/${encodeURIComponent(q)}`)
  if (full.ok) {
    const { result } = (await full.json()) as { result: { postcode: string; outcode: string; latitude: number; longitude: number } }
    if (result?.latitude != null) return { postcode: result.postcode, outcode: result.outcode, latitude: result.latitude, longitude: result.longitude }
  }
  const out = await fetch(`${base}/outcodes/${encodeURIComponent(q.replace(/\s+/g, ''))}`)
  if (out.ok) {
    const { result } = (await out.json()) as { result: { outcode: string; latitude: number; longitude: number } }
    if (result?.latitude != null) return { postcode: result.outcode, outcode: result.outcode, latitude: result.latitude, longitude: result.longitude }
  }
  return null
}

/** Drive minutes from each operator to a job, via Geoapify's route matrix. Empty if no key is set. */
export async function driveMinutes(env: Env, job: { lat: number; lng: number }, ops: { id: string; lat: number; lng: number }[]) {
  const minutes: Record<string, number> = {}
  if (!env.GEOAPIFY_API_KEY || ops.length === 0) return minutes
  const list = ops.slice(0, 50)
  const res = await fetch(`https://api.geoapify.com/v1/routematrix?apiKey=${env.GEOAPIFY_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'drive', sources: list.map((o) => ({ location: [o.lng, o.lat] })), targets: [{ location: [job.lng, job.lat] }] }),
  })
  if (!res.ok) return minutes
  const data = (await res.json()) as { sources_to_targets?: { source_index: number; time: number | null }[][] }
  for (const row of data.sources_to_targets ?? []) {
    for (const cell of row) if (cell?.time != null) minutes[list[cell.source_index].id] = Math.round(cell.time / 60)
  }
  return minutes
}

/** Send an email with Resend. Returns false (and logs) if it fails or no key is set. */
export async function sendEmail(env: Env, to: string, subject: string, html: string) {
  if (!env.RESEND_API_KEY) {
    console.warn('RESEND_API_KEY not set; email not sent', { to, subject })
    return false
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM ?? 'Ultima <onboarding@resend.dev>', to, subject, html }),
  })
  if (!res.ok) console.error('Resend error', res.status, await res.text())
  return res.ok
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

export function emailLayout(title: string, paragraphs: string[], cta?: { label: string; url: string }) {
  return `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#0f1b2d">
  <h2 style="margin:0 0 12px">${esc(title)}</h2>
  ${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.5">${esc(p)}</p>`).join('')}
  ${cta ? `<p style="margin:24px 0"><a href="${cta.url}" style="background:#1959c2;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${esc(cta.label)}</a></p>` : ''}
  <p style="font-size:12px;color:#64748b;margin-top:32px">Ultima operator network</p>
</div>`
}
