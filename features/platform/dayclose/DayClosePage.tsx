import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { DayClose } from './DayClose'
export default async function DayClosePage({
  searchParams,
}: {
  searchParams: Promise<{ locationId?: string; businessDate?: string }>
}) {
  const p = await searchParams
  const [r, s] = await Promise.all([
    read('dayCloseSummary', { locationId: p.locationId, businessDate: p.businessDate }),
    read('setupStatus'),
  ])
  return (
    <Page title="Day close" settings={s.data || {}} error={r.error}>
      {r.success && <DayClose data={r.data} settings={s.data || {}} />}
    </Page>
  )
}
