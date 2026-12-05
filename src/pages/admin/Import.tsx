import { useEffect, useRef, useState } from 'react'
import { api, errMsg } from '../../lib/api'
import { Button, Card, ErrorText, Field, Input, PageHeader, Select } from '../../components/ui'

type Status = {
  steps: string[]
  counts: Record<string, number>
  files: { copied: number; waiting: number; failed: number }
}
type PageResult = { step: string; imported: number; remaining: number; nextCursor: number | null }

const STEP_LABELS: Record<string, string> = {
  operator_filter: 'Operator filters',
  dispatch_job_type: 'Dispatch job types',
  operator_company: 'Operator companies',
  user: 'Users',
  operator_membership: 'Company memberships',
  evidence_submission: 'Evidence documents',
  operator_approval: 'Operator approvals',
  document_request: 'Document requests',
  dispatch_search: 'Dispatch searches',
  callout: 'Callouts',
}

export default function Import() {
  const [status, setStatus] = useState<Status | null>(null)
  const [app, setApp] = useState('ultima-38065')
  const [version, setVersion] = useState('version-test')
  const [token, setToken] = useState('')
  const [running, setRunning] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [progress, setProgress] = useState<Record<string, number>>({})
  const [error, setError] = useState<string | null>(null)
  const stop = useRef(false)

  async function load() {
    try {
      setStatus(await api.get<Status>('/admin/import/status'))
    } catch (e) {
      setError(errMsg(e))
    }
  }
  useEffect(() => { load() }, [])

  const say = (line: string) => setLog((l) => [...l.slice(-200), line])

  async function runImport() {
    if (!status) return
    stop.current = false
    setRunning(true)
    setError(null)
    setLog([])
    setProgress({})
    try {
      for (const step of status.steps) {
        let cursor: number | null = 0
        let total = 0
        while (cursor !== null && !stop.current) {
          const r: PageResult = await api.post<PageResult>('/admin/import/page', { app: app.trim(), version, token: token.trim(), step, cursor })
          total += r.imported
          setProgress((p) => ({ ...p, [step]: total }))
          cursor = r.nextCursor
        }
        say(`${STEP_LABELS[step] ?? step}: ${total} imported`)
        if (stop.current) break
      }
      if (!stop.current) {
        say('Records done. Copying document files…')
        await copyFiles()
      }
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setRunning(false)
      load()
    }
  }

  async function copyFiles() {
    let copied = 0
    let failed = 0
    while (!stop.current) {
      const r = await api.post<{ done: boolean; copied?: boolean; file?: string }>('/admin/import/file')
      if (r.done) break
      if (r.copied) copied++
      else {
        failed++
        say(`Couldn't copy ${r.file ?? 'a file'}`)
      }
      if ((copied + failed) % 10 === 0) say(`Files: ${copied} copied so far`)
    }
    say(`Files: ${copied} copied${failed ? `, ${failed} failed` : ''}`)
  }

  async function runFilesOnly() {
    stop.current = false
    setRunning(true)
    setError(null)
    try {
      await api.post('/admin/import/retry-files')
      await copyFiles()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setRunning(false)
      load()
    }
  }

  return (
    <>
      <PageHeader title="Import from Bubble" subtitle="Copies operators, documents and history from the Bubble app into this one. Bubble is only read, never changed." />
      <ErrorText error={error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              runImport()
            }}
          >
            <Field label="Bubble app id" hint="The part before .bubbleapps.io">
              <Input value={app} onChange={(e) => setApp(e.target.value)} required />
            </Field>
            <Field label="Which Bubble database" hint="Your data is in the test database today">
              <Select value={version} onChange={(e) => setVersion(e.target.value)}>
                <option value="version-test">Test (version-test)</option>
                <option value="live">Live</option>
              </Select>
            </Field>
            <Field label="Bubble API token" hint="Bubble → Settings → API → Generate a new API token. It's used for this import only and isn't saved.">
              <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} required />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" disabled={running || !status}>{running ? 'Importing…' : 'Start import'}</Button>
              {running && <Button type="button" variant="secondary" onClick={() => { stop.current = true }}>Stop</Button>}
            </div>
            <p className="text-xs text-slate-500">Running it again is safe: records already imported are updated, not duplicated. Keep this page open until it finishes.</p>
          </form>
          {log.length > 0 && (
            <pre className="mt-6 max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{log.join('\n')}</pre>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">In this app now</h2>
          {status ? (
            <dl className="space-y-1 text-sm">
              {status.steps.map((s, i) => {
                const table = Object.keys(status.counts)[i]
                return (
                  <div key={s} className="flex justify-between gap-2">
                    <dt className="text-slate-600">{STEP_LABELS[s] ?? s}</dt>
                    <dd className="font-medium tabular-nums">
                      {status.counts[table]}
                      {running && progress[s] !== undefined && <span className="ml-1 text-xs text-emerald-600">(+{progress[s]})</span>}
                    </dd>
                  </div>
                )
              })}
              <div className="mt-3 border-t pt-3">
                <div className="flex justify-between"><dt className="text-slate-600">Files copied</dt><dd className="font-medium">{status.files.copied}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-600">Files waiting</dt><dd className="font-medium">{status.files.waiting}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-600">Files failed</dt><dd className="font-medium">{status.files.failed}</dd></div>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-slate-500">Loading…</p>
          )}
          {status && (status.files.waiting > 0 || status.files.failed > 0) && (
            <Button className="mt-4" variant="secondary" disabled={running} onClick={runFilesOnly}>Copy remaining files</Button>
          )}
        </Card>
      </div>
    </>
  )
}
