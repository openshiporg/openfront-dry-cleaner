import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Section } from '../lib/ui'
import { money as formatMoney, label, count } from '../lib/format'
import { Status } from '../lib/ui'
import { OrderControls } from './OrderControls'
import { OrderMoney } from './OrderMoney'
import { OrderIssues } from '../accounts/OrderIssues'
import { BookDelivery } from '../delivery/BookDelivery'
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const r = await read('orderDetail', { id })
  if (!r.success) return <Page title="Order" error={r.error} />
  const { order: o } = r.data
  const settings = await read('setupStatus')
  const s = settings.data || {}
  const money = (n: number, currency = o.currencyCode) =>
    formatMoney(n, currency, s.locale || 'en-US')
  const date = (iso: string) =>
    new Intl.DateTimeFormat(s.locale || 'en-US', {
      timeZone: s.timezone || 'America/New_York',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso))
  return (
    <Page title={'Ticket ' + o.ticketNumber} settings={s}>
      <div className="flex flex-wrap gap-3">
        <Status value={o.status} />
        <Status value={o.paymentStatus} />
        <Link className="underline" href={'/dashboard/platform/customers/' + o.customer.id}>
          {o.customer.firstName} {o.customer.lastName}
        </Link>
        <span>{o.customer.phone}</span>
      </div>
      {o.customer.alertNote && (
        <p className="rounded border p-3 font-semibold">Alert: {o.customer.alertNote}</p>
      )}
      <p>
        {count(o.pieceCount, 'piece')} · {count(o.bagsIn, 'bag')} in · {count(o.bagsOut, 'bag')} out
        · Rack {o.rackLabel || 'not set'}
      </p>
      <p>Promised {o.promisedAt ? date(o.promisedAt) : 'not set'}</p>
      <OrderControls data={r.data} />
      <Section title="Items">
        {o.lines.map((l: any) => (
          <div key={l.id} className="border-b pb-3 text-sm">
            <p className="flex justify-between">
              <b>
                {l.name} × {l.quantity}
              </b>
              <span>{money(l.totalAmount, o.currencyCode)}</span>
            </p>
            {l.weightGrams > 0 && <p>{l.weightGrams} g</p>}
            <p>{l.notes}</p>
            {l.upcharges?.map((u: any, i: number) => (
              <p key={i}>{u.name}</p>
            ))}
            {l.releaseFormText && <p>Release: {l.releaseAcceptedBy || 'not accepted'}</p>}
          </div>
        ))}
        {o.adjustments.map((a: any) => (
          <p key={a.id}>
            {a.label}: {money(a.amount, o.currencyCode)}
          </p>
        ))}
        <p>Tax {money(o.taxAmount, o.currencyCode)}</p>
        <p className="font-semibold">
          Total {money(o.totalAmount, o.currencyCode)} · Paid {money(o.paidAmount, o.currencyCode)}{' '}
          · Balance {money(o.balanceAmount, o.currencyCode)}
        </p>
        <p>Customer note: {o.customerNote || '—'}</p>
        <p>Staff note: {o.staffNote || '—'}</p>
      </Section>
      <Section title="Pieces">
        {o.garments.map((g: any) => (
          <p className="text-sm" key={g.id}>
            {g.code} · {g.description} · {label(g.stage)} · {g.color} {g.brand} {g.conditionText}
          </p>
        ))}
      </Section>
      <OrderMoney order={o} />
      {['ready', 'unclaimed'].includes(o.status) && !o.stops.some((s: any) => s.kind === 'delivery' && ['scheduled', 'assigned', 'en_route', 'arrived'].includes(s.status)) && <BookDelivery orderId={o.id} customerId={o.customer.id} />}
      {o.stops.length > 0 && (
        <Section title="Stops">
          {o.stops.map((s: any) => (
            <p key={s.id}>
              {s.kind} · {s.date} · {s.status} · {s.address1}
            </p>
          ))}
        </Section>
      )}
      <OrderIssues data={r.data} />
      {o.issues.length > 0 && (
        <Section title="Issues">
          {o.issues.map((i: any) => (
            <p key={i.id}>
              {i.kind} · {i.status} · {i.description}
            </p>
          ))}
        </Section>
      )}
      <Section title="Timeline">
        {o.events.map((e: any) => (
          <p className="text-sm" key={e.id}>
            {date(e.at)} · {e.actor?.name || e.actorKind} · {e.summary}
          </p>
        ))}
      </Section>
    </Page>
  )
}
