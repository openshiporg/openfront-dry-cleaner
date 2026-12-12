import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { BoardRuns } from './BoardRuns'
import { NewPickup } from './NewPickup'
import { Recurring } from './Recurring'
import { readOp } from './server'

const tabs = [
  ['board', 'Board'],
  ['new', 'New pickup'],
  ['repeat', 'Repeat pickups'],
]

export default async function DeliveryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; tab?: string }>
}) {
  const p = await searchParams
  const tab = tabs.some(([v]) => v === p.tab) ? p.tab! : 'board'
  const settings = await read('setupStatus')
  const s = settings.data || {}
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: s.timezone || 'America/New_York' }).format(new Date())
  const date = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : today
  const query = (t: string, d = date) => `?tab=${t}&date=${d}`
  let body
  if (tab === 'board') {
    const board = await readOp('deliveryBoard', { date })
    body = board.success ? (
      <BoardRuns board={board.data} locations={s.locations || []} />
    ) : (
      <p role="alert">{board.error}</p>
    )
  } else if (tab === 'repeat') {
    const rec = await readOp('recurringSchedules', {})
    body = rec.success ? <Recurring rows={rec.data.recurring} /> : <p role="alert">{rec.error}</p>
  } else body = <NewPickup />
  return (
    <Page title="Delivery" settings={s} error={settings.success ? null : settings.error}>
      <nav className="flex flex-wrap items-end gap-3 text-sm" aria-label="Delivery views">
        {tabs.map(([v, t]) => (
          <Link
            key={v}
            href={query(v)}
            className={'flex min-h-11 items-center rounded-md border px-4 ' + (v === tab ? 'bg-muted font-semibold' : '')}
          >
            {t}
          </Link>
        ))}
        {tab === 'board' && (
          <form className="flex items-end gap-2">
            <input type="hidden" name="tab" value="board" />
            <label className="grid gap-1">
              Day
              <input className="h-11 rounded-md border bg-background px-3" type="date" name="date" defaultValue={date} />
            </label>
            <button className="h-11 rounded-md border px-4">Show</button>
          </form>
        )}
      </nav>
      {body}
    </Page>
  )
}
