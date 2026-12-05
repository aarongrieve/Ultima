import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { Availability } from '../../lib/types'
import { availabilityLabel } from '../../lib/types'
import { fmtDate } from '../../lib/format'
import { Button, Card, ErrorText, Field, Input, PageHeader, Select } from '../../components/ui'

interface MyCompanyData {
  id: string
  company_name: string
  availability: Availability
  available_until: string | null
  duty_contact_name: string | null
  duty_phone: string | null
  duty_email: string | null
  backup_phone: string | null
  base_postcode: string | null
  travel_radius_miles: number | null
  profile_last_confirmed_at: string | null
  is_company_admin: boolean
}

export default function MyCompany() {
  const [c, setC] = useState<MyCompanyData | null>(null)
  const [form, setForm] = useState<Partial<MyCompanyData>>({})
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function load() {
    const { data, error } = await supabase.rpc('my_company')
    if (error) setError(error.message)
    setC(data as MyCompanyData | null)
    setForm({})
  }
  useEffect(() => { load() }, [])

  if (!c) return error ? <ErrorText error={error} /> : <p className="text-sm text-slate-500">Loading…</p>

  const v = <K extends keyof MyCompanyData>(k: K) => (k in form ? form[k] : c[k]) as MyCompanyData[K]
  const set = (k: keyof MyCompanyData, value: string) => setForm((f) => ({ ...f, [k]: value }))
  const readOnly = !c.is_company_admin

  async function save() {
    setError(null)
    const { error } = await supabase.rpc('update_my_company', { p: form })
    if (error) return setError(error.message)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
    load()
  }

  return (
    <>
      <PageHeader title={c.company_name} subtitle={`Details last confirmed ${fmtDate(c.profile_last_confirmed_at)}`} />
      <ErrorText error={error} />
      {readOnly && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Only your company admin can change these details.</p>}
      <Card className="max-w-3xl">
        <h2 className="mb-1 font-semibold">Duty details</h2>
        <p className="mb-4 text-sm text-slate-500">This is who Ultima calls when there's a job near you. Please keep it up to date.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Availability">
            <Select disabled={readOnly} value={v('availability')} onChange={(e) => set('availability', e.target.value)}>
              {Object.entries(availabilityLabel).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Available until" hint="Leave blank if ongoing">
            <Input disabled={readOnly} type="date" value={v('available_until') ?? ''} onChange={(e) => set('available_until', e.target.value)} />
          </Field>
          <Field label="Duty contact name"><Input disabled={readOnly} value={v('duty_contact_name') ?? ''} onChange={(e) => set('duty_contact_name', e.target.value)} /></Field>
          <Field label="Duty phone"><Input disabled={readOnly} type="tel" value={v('duty_phone') ?? ''} onChange={(e) => set('duty_phone', e.target.value)} /></Field>
          <Field label="Duty email"><Input disabled={readOnly} type="email" value={v('duty_email') ?? ''} onChange={(e) => set('duty_email', e.target.value)} /></Field>
          <Field label="Backup phone"><Input disabled={readOnly} type="tel" value={v('backup_phone') ?? ''} onChange={(e) => set('backup_phone', e.target.value)} /></Field>
          <Field label="Base postcode"><Input disabled={readOnly} value={v('base_postcode') ?? ''} onChange={(e) => set('base_postcode', e.target.value)} /></Field>
          <Field label="How far will you travel? (miles)"><Input disabled={readOnly} type="number" value={v('travel_radius_miles') ?? ''} onChange={(e) => set('travel_radius_miles', e.target.value)} /></Field>
        </div>
        {!readOnly && (
          <div className="mt-6 flex items-center gap-3">
            <Button onClick={save}>{Object.keys(form).length ? 'Save changes' : 'Confirm details are correct'}</Button>
            {saved && <span className="text-sm text-emerald-700">Thanks, your details are saved.</span>}
          </div>
        )}
      </Card>
    </>
  )
}
