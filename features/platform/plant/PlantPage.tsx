import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Retry } from '../shell/Retry'
import { Section } from '../lib/ui'
import { label } from '../lib/format'
import { AlterationsScreen } from './AlterationsScreen'
import { AssemblyScreen } from './AssemblyScreen'
import { RackScreen } from './RackScreen'
import { ScanScreen } from './ScanScreen'
import { TransfersScreen } from './TransfersScreen'

export default async function PlantPage({
  searchParams,
  area = 'plant',
}: {
  searchParams: Promise<{ locationId?: string }>
  area?: string
}) {
  const p = await searchParams
  const settings = await read('setupStatus')
  const s = settings.data || {}
  const locationId = p.locationId || undefined
  const op = (
    {
      plant: 'plantBoard',
      scan: 'plantBoard',
      assembly: 'assemblyBoard',
      transfers: 'transferBoard',
      alterations: 'alterationQueue',
      rack: 'plantBoard',
    } as Record<string, string>
  )[area]
  const r = await read(op, { locationId })
  const out = area === 'alterations' ? await read('outsourceBoard') : null
  // The board and its scans use the store in the address. When the list cannot name it, it stays the selected option.
  const listed = s.locations?.some((l: any) => l.id === locationId)
  const boardStore = r.data?.locationId === locationId ? r.data?.locationName : null
  return (
    <Page
      title={label(area === 'plant' ? 'plant board' : area)}
      settings={s}
      error={r.error || out?.error}
    >
      <form className="flex flex-wrap items-end gap-3">
        <label className="grid gap-2 text-sm">
          Store
          {/* Keyed: an open select falls back to its first option when a refresh removes the selected one. */}
          <select
            key={`${locationId || ''}:${listed}`}
            className="h-11 rounded border bg-background px-3"
            name="locationId"
            defaultValue={p.locationId || ''}
          >
            <option value="">
              {area === 'plant' || area === 'scan' ? 'All stores' : 'Default location'}
            </option>
            {locationId && !listed && (
              <option value={locationId}>{boardStore || 'Current store (name unavailable)'}</option>
            )}
            {s.locations?.map((l: any) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <button className="h-11 rounded border px-4">Apply</button>
      </form>
      {!settings.success && (
        <div className="grid justify-items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <p role="alert" className="text-sm">
            The store list could not be loaded. The store shown above has not changed.
          </p>
          <Retry />
        </div>
      )}
      {r.success && (
        <>
          {area === 'plant' ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
                {r.data.stages.map((c: any) => (
                  <Section key={c.stage} title={label(c.stage)}>
                    <p className="text-3xl font-semibold">{c.pieces}</p>
                    <p>{c.orders} orders</p>
                    <p className={c.latePieces ? 'text-destructive' : ''}>
                      {c.latePieces} late pieces · {c.lateOrders} late orders
                    </p>
                  </Section>
                ))}
              </div>
              {['late', 'dueToday', 'dueTomorrow'].map((k) => (
                <Section
                  key={k}
                  title={
                    k === 'dueToday' ? 'Due today' : k === 'dueTomorrow' ? 'Due tomorrow' : 'Late'
                  }
                >
                  {!r.data[k].length && <p>No orders.</p>}
                  {r.data[k].map((o: any) => (
                    <Link
                      className="grid gap-1 rounded border p-3 text-sm"
                      key={o.orderId}
                      href={'/dashboard/platform/orders/' + o.orderId}
                    >
                      <b>
                        Ticket {o.ticketNumber} · {o.customerName}
                      </b>
                      <span>
                        {o.pieceCount} pieces · {o.location?.name} ·{' '}
                        {o.dueAt
                          ? new Intl.DateTimeFormat(s.locale, {
                              timeZone: s.timezone,
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            }).format(new Date(o.dueAt))
                          : 'No due date'}
                      </span>
                      <span>
                        {Object.entries(o.stages)
                          .map(([stage, n]) => `${label(stage)}: ${n}`)
                          .join(' · ')}
                      </span>
                    </Link>
                  ))}
                </Section>
              ))}
            </>
          ) : (
            <>
              {area === 'scan' && <ScanScreen data={r.data} locationId={locationId} />}
              {area === 'rack' && <RackScreen />}
              {area === 'assembly' && <AssemblyScreen data={r.data} locationId={locationId} />}
              {area === 'transfers' && <TransfersScreen data={r.data} />}
              {area === 'alterations' && out?.data && (
                <AlterationsScreen data={r.data} outsourced={out.data} />
              )}
            </>
          )}
        </>
      )}
    </Page>
  )
}
