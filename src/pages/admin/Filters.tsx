import { useEffect, useState } from 'react'
import { api, errMsg } from '../../lib/api'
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
    const [f, j] = await Promise.all([api.get<OperatorFilter[]>('/filters'), api.get<JobType[]>('/job-types')])
    setFilters(f)
    setJobTypes(j)
  }
  useEffect(() => { load() }, [])

  async function run(p: Promise<unknown>) {
    try {
      await p
      setError(null)
      load()
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const categories = [...new Set(filters.map((f) => f.category))]

  return (
    <>
      <PageHeader title="Filters & job types" subtitle="The tags used to describe what each operator does, and the job types they can be approved for" />
      <ErrorText error={error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h2 className="mb-4 font-semibold">Operator filters</h2>
          <form className="mb-6 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(api.post('/admin/filters', { name: name.trim(), category: category.trim() || 'Services' })).then(() => setName('')) }}>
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
                      <button className="text-brand-700 hover:underline" onClick={() => { const n = window.prompt('Rename filter', f.name); if (n?.trim()) run(api.patch(`/admin/filters/${f.id}`, { name: n.trim() })) }}>Rename</button>
                      <button className="text-slate-600 hover:underline" onClick={() => run(api.patch(`/admin/filters/${f.id}`, { archived: !f.archived }))}>{f.archived ? 'Restore' : 'Archive'}</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
        <Card>
          <h2 className="mb-4 font-semibold">Dispatch job types</h2>
          <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (jobName.trim()) run(api.post('/admin/job-types', { name: jobName.trim() })).then(() => setJobName('')) }}>
            <Input placeholder="New job type" value={jobName} onChange={(e) => setJobName(e.target.value)} />
            <Button type="submit">Add</Button>
          </form>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {jobTypes.map((j) => (
              <li key={j.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className={j.archived ? 'text-slate-400 line-through' : ''}>{j.name}</span>
                <button className="text-xs text-slate-600 hover:underline" onClick={() => run(api.patch(`/admin/job-types/${j.id}`, { archived: !j.archived }))}>{j.archived ? 'Restore' : 'Archive'}</button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  )
}
