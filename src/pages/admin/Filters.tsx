import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { JobType, OperatorFilter } from '../../lib/types'
import { Button, Card, ErrorText, Input, PageHeader } from '../../components/ui'

export default function Filters() {
  const [filters, setFilters] = useState<OperatorFilter[]>([])
  const [jobTypes, setJobTypes] = useState<JobType[]>([])
  const [name, setName] = useState('')
  const [category, setCategory] = useState('Services')
  const [jobName, setJobName] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function load() {
    const [f, j] = await Promise.all([
      supabase.from('operator_filters').select('*').order('category').order('name'),
      supabase.from('dispatch_job_types').select('*').order('name'),
    ])
    setFilters((f.data as OperatorFilter[]) ?? [])
    setJobTypes((j.data as JobType[]) ?? [])
  }
  useEffect(() => { load() }, [])

  async function run(p: PromiseLike<{ error: { message: string } | null }>) {
    const { error } = await p
    if (error) setError(error.message)
    else { setError(null); load() }
  }

  const categories = [...new Set(filters.map((f) => f.category))]

  return (
    <>
      <PageHeader title="Filters & job types" subtitle="The tags used to describe what each operator does, and the job types they can be approved for" />
      <ErrorText error={error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h2 className="mb-4 font-semibold">Operator filters</h2>
          <form className="mb-6 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(supabase.from('operator_filters').insert({ name: name.trim(), category: category.trim() || 'Services' })).then(() => setName('')) }}>
            <Input placeholder="New filter, e.g. Biohazard clean-up" value={name} onChange={(e) => setName(e.target.value)} className="flex-1" />
            <Input list="categories" placeholder="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-40" />
            <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <Button type="submit">Add</Button>
          </form>
          {categories.map((cat) => (
            <div key={cat} className="mb-5">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{cat}</div>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {filters.filter((f) => f.category === cat).map((f) => (
                  <li key={f.id} className="flex items-center justify-between px-3 py-2 text-sm">
                    <span className={f.archived ? 'text-slate-400 line-through' : ''}>{f.name}</span>
                    <span className="flex gap-3 text-xs">
                      <button className="text-brand-700 hover:underline" onClick={() => { const n = window.prompt('Rename filter', f.name); if (n?.trim()) run(supabase.from('operator_filters').update({ name: n.trim() }).eq('id', f.id)) }}>Rename</button>
                      <button className="text-slate-600 hover:underline" onClick={() => run(supabase.from('operator_filters').update({ archived: !f.archived }).eq('id', f.id))}>{f.archived ? 'Restore' : 'Archive'}</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
        <Card>
          <h2 className="mb-4 font-semibold">Dispatch job types</h2>
          <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (jobName.trim()) run(supabase.from('dispatch_job_types').insert({ name: jobName.trim() })).then(() => setJobName('')) }}>
            <Input placeholder="New job type" value={jobName} onChange={(e) => setJobName(e.target.value)} />
            <Button type="submit">Add</Button>
          </form>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {jobTypes.map((j) => (
              <li key={j.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className={j.archived ? 'text-slate-400 line-through' : ''}>{j.name}</span>
                <button className="text-xs text-slate-600 hover:underline" onClick={() => run(supabase.from('dispatch_job_types').update({ archived: !j.archived }).eq('id', j.id))}>{j.archived ? 'Restore' : 'Archive'}</button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  )
}
