import { supabase } from './supabase'

export interface PostcodeResult {
  postcode: string
  outcode: string
  latitude: number
  longitude: number
}

/** UK postcode lookup via postcodes.io (free, no key). Accepts full postcodes or outcodes like "CF10". */
export async function lookupPostcode(input: string): Promise<PostcodeResult | null> {
  const q = input.trim().toUpperCase()
  if (!q) return null
  const full = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(q)}`)
  if (full.ok) {
    const { result } = await full.json()
    return { postcode: result.postcode, outcode: result.outcode, latitude: result.latitude, longitude: result.longitude }
  }
  const out = await fetch(`https://api.postcodes.io/outcodes/${encodeURIComponent(q.replace(/\s+/g, ''))}`)
  if (out.ok) {
    const { result } = await out.json()
    if (result?.latitude == null) return null
    return { postcode: result.outcode, outcode: result.outcode, latitude: result.latitude, longitude: result.longitude }
  }
  return null
}

/** Drive times (minutes) from each operator to the job, via the drive-times Edge Function (keeps the Geoapify key private). */
export async function driveMinutes(
  job: { lat: number; lng: number },
  operators: { id: string; lat: number; lng: number }[],
): Promise<Record<string, number>> {
  if (operators.length === 0) return {}
  const { data, error } = await supabase.functions.invoke('drive-times', {
    body: { job, operators: operators.slice(0, 50) },
  })
  if (error || !data) return {}
  return data.minutes ?? {}
}
