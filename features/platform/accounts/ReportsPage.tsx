import { Page } from '../shell/Page'
import { readOp } from './ops'
import { Reports } from './Reports'

const NAMES = ['sales', 'pieces', 'on_time', 'turnaround', 'redo', 'pressers', 'deliveries', 'receivables', 'tax']

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const p = await searchParams
  const name = NAMES.includes(p.name) ? p.name : 'sales'
  const [r, status] = await Promise.all([
    readOp('report', { name, from: p.from || undefined, to: p.to || undefined, locationId: p.locationId || undefined }),
    readOp('setupStatus'),
  ])
  const s = status.data || {}
  return (
    <Page title="Reports" settings={s} error={r.success ? null : r.error}>
      {r.success && <Reports names={NAMES} name={name} data={r.data} locations={s.locations || []} locationId={p.locationId || ''} />}
    </Page>
  )
}
