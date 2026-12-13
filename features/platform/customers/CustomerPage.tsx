import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { Section } from '../lib/ui'
import { money as formatMoney, label } from '../lib/format'
import { CustomerForm } from './CustomerForm'
import { CustomerMoney } from './CustomerMoney'
import { CustomerConsent } from './CustomerConsent'
import { readOp } from '../accounts/ops'
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const r = await read('customerDetail', { id })
  if (!r.success) return <Page title="Customer" error={r.error} />
  const d = r.data,
    c = d.customer
  const [settings, store] = await Promise.all([read('setupStatus'), readOp('publicStore')])
  const pub = store.success ? store.data : {}
  const s = settings.data || {}
  const money = (n: number) => formatMoney(n, s.currencyCode || 'USD', s.locale || 'en-US')
  return (
    <Page title={c.firstName + ' ' + c.lastName} settings={s}>
      <div className="flex flex-wrap gap-4">
        <Link className="underline" href={'/dashboard/platform/checkout?customerId=' + id}>
          Pickup / take payment
        </Link>
        <Link className="underline" href={'/dashboard/platform/orders?customerId=' + id}>
          All orders
        </Link>
      </div>
      <CustomerForm customer={c} />
      <Section title="Orders">
        {d.orders.map((o: any) => (
          <p key={o.id}>
            <Link className="underline" href={'/dashboard/platform/orders/' + o.id}>
              Ticket {o.ticketNumber}
            </Link>{' '}
            · {label(o.status)} · {money(o.totalAmount)} · Due {money(o.balanceAmount)}
          </p>
        ))}
      </Section>
      <Section title={'Credit ledger · ' + money(c.creditBalanceAmount)}>
        {d.credit.length ? (
          d.credit.map((e: any) => (
            <p key={e.id}>
              {new Intl.DateTimeFormat(s.locale || 'en-US', {
                timeZone: s.timezone || 'America/New_York',
                dateStyle: 'medium',
              }).format(new Date(e.createdAt))}{' '}
              · {e.kind} · {money(e.amount)} · {e.note}
            </p>
          ))
        ) : (
          <p>No credit entries.</p>
        )}
      </Section>
      <CustomerConsent customer={c} cards={d.cards} autoText={pub.autoChargeConsentText || ''} autoTextId={pub.autoChargeConsentTextId || ''} smsText={pub.smsConsentText || ''} />
      <CustomerMoney customerId={id} cards={d.cards} connected={Boolean(s.cardPayments)} />
      <Section title="Addresses">
        {d.addresses.map((a: any) => (
          <p key={a.id}>
            {a.address1}, {a.city} {a.postalCode} · {a.instructions}
          </p>
        ))}
      </Section>
      <Section title="Issues">
        {d.issues.length ? (
          d.issues.map((i: any) => (
            <p key={i.id}>
              {i.kind} · {i.status} · {i.description}
            </p>
          ))
        ) : (
          <p>No issues.</p>
        )}
      </Section>
    </Page>
  )
}
