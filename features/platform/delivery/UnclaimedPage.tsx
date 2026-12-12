import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Unclaimed } from './Unclaimed'
import { readOp } from './server'

export default async function UnclaimedPage({ searchParams }: { searchParams: Promise<{ minDays?: string }> }) {
  const p = await searchParams
  const settings = await read('setupStatus')
  const s = settings.data || {}
  const minDays = Math.max(Number(p.minDays) || 0, 0)
  const r = await readOp('unclaimedAging', { minDays })
  return (
    <Page title="Unclaimed orders" settings={s} error={r.success ? null : r.error}>
      {r.success && <Unclaimed data={r.data} currency={s.currencyCode || 'USD'} minDays={minDays} />}
    </Page>
  )
}
