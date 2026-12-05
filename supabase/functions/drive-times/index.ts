// Drive times from each operator to a job, using Geoapify's route matrix.
// Keeps GEOAPIFY_API_KEY server-side. Only staff and dispatchers may call it.
import { cors, json, requireRpc } from '../_shared/util.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (!(await requireRpc(req, 'can_dispatch'))) return json({ error: 'not allowed' }, 403)

  const key = Deno.env.get('GEOAPIFY_API_KEY')
  if (!key) return json({ minutes: {} })

  const { job, operators } = (await req.json()) as {
    job: { lat: number; lng: number }
    operators: { id: string; lat: number; lng: number }[]
  }
  const ops = (operators ?? []).slice(0, 50)
  if (!ops.length) return json({ minutes: {} })

  const res = await fetch(`https://api.geoapify.com/v1/routematrix?apiKey=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'drive',
      sources: ops.map((o) => ({ location: [o.lng, o.lat] })),
      targets: [{ location: [job.lng, job.lat] }],
    }),
  })
  if (!res.ok) return json({ minutes: {}, error: `geoapify ${res.status}` })
  const data = await res.json()
  const minutes: Record<string, number> = {}
  for (const row of data.sources_to_targets ?? []) {
    for (const cell of row) {
      if (cell?.time != null) minutes[ops[cell.source_index].id] = Math.round(cell.time / 60)
    }
  }
  return json({ minutes })
})
