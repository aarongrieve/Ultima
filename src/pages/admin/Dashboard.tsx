import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { Card, ErrorText, PageHeader } from '../../components/ui'

type Metrics = Record<string, number | null>

const tiles: { key: string; label: string; to: string }[] = [
  { key: 'operators_active', label: 'Active operators', to: '/operators' },
  { key: 'operators_available', label: 'Available for callouts', to: '/operators?availability=available_for_callouts' },
  { key: 'operators_missing_location', label: 'Missing dispatch location', to: '/operators?missing=location' },
  { key: 'profiles_stale', label: 'Profiles not confirmed in 90 days', to: '/operators?stale=1' },
  { key: 'evidence_in_review', label: 'Documents waiting for review', to: '/documents' },
  { key: 'evidence_expiring_30d', label: 'Documents expiring in 30 days', to: '/documents?tab=expiring' },
  { key: 'callouts_open', label: 'Open callouts', to: '/callouts' },
  { key: 'operators_archived', label: 'Archived operators', to: '/operators?archived=1' },
]

export default function Dashboard() {
  const [m, setM] = useState<Metrics | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.rpc('admin_metrics').then(({ data, error }) => {
      if (error) setError(error.message)
      else setM(data as Metrics)
    })
  }, [])

  const searches = m?.searches_30d ?? 0
  const accepted = m?.searches_accepted_30d ?? 0

  return (
    <>
      <PageHeader title="Dashboard" subtitle="The operator network at a glance" />
      <ErrorText error={error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.key} to={t.to}>
            <Card className="transition hover:border-brand-500">
              <div className="text-3xl font-semibold">{m ? (m[t.key] ?? 0) : '…'}</div>
              <div className="mt-1 text-sm text-slate-500">{t.label}</div>
            </Card>
          </Link>
        ))}
      </div>
      <h2 className="mb-3 mt-10 text-lg font-semibold">Dispatch, last 30 days</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><div className="text-3xl font-semibold">{m ? searches : '…'}</div><div className="mt-1 text-sm text-slate-500">Searches</div></Card>
        <Card><div className="text-3xl font-semibold">{m ? (searches ? `${Math.round((accepted / searches) * 100)}%` : '—') : '…'}</div><div className="mt-1 text-sm text-slate-500">Accepted by an operator</div></Card>
        <Card><div className="text-3xl font-semibold">{m ? (m.avg_minutes_to_acceptance_30d ?? '—') : '…'}</div><div className="mt-1 text-sm text-slate-500">Average minutes to acceptance</div></Card>
      </div>
    </>
  )
}
