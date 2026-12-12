import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { DriverRun } from './DriverRun'
import { readOp } from './server'

export default async function DriverPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const p = await searchParams
  const settings = await read('setupStatus')
  const s = settings.data || {}
  const date = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : undefined
  const r = await readOp('myRun', { date })
  return (
    <Page title="My run" settings={s} error={r.success ? null : r.error}>
      {r.success && <DriverRun run={r.data} />}
    </Page>
  )
}
