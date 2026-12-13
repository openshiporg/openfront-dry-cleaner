import Link from 'next/link'
import { Page } from '../shell/Page'
import { Section, Status } from '../lib/ui'
import { money, label } from '../lib/format'
import { readOp } from './ops'
import { AccountInvoices } from './AccountInvoices'
import { StatementsButton } from './StatementsButton'
import { AccountTerms } from './AccountTerms'
import { AccountContacts } from './AccountContacts'
import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [r, status, pl] = await Promise.all([
    readOp('accountSummary', { accountId: id }),
    readOp('setupStatus'),
    keystoneClient<{ priceLists: { id: string; name: string }[] }>('query { priceLists(where: { isActive: { equals: true } }, orderBy: [{ name: asc }], take: 50) { id name } }'),
  ])
  const lists = pl.success ? pl.data.priceLists || [] : []
  const s = status.data || {}
  if (!r.success) return <Page title="Account" settings={s} error={r.error} />
  const { account: a, unbilled, invoices, overdueAmount } = r.data
  const fmt = (n: number) => money(n, s.currencyCode || 'USD', s.locale || 'en-US')
  return (
    <Page title={a.name} settings={s}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Status value={a.status} />
        <span>{a.accountNumber}</span>
        <span>{label(a.kind)}</span>
        <Link className="underline" href="/dashboard/platform/accounts">All accounts</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Balance owed</p><p className="text-xl font-semibold">{fmt(a.balanceAmount)}</p></div>
        <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Overdue</p><p className="text-xl font-semibold">{fmt(overdueAmount)}</p></div>
        <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Not yet invoiced</p><p className="text-xl font-semibold">{fmt(unbilled.totalAmount)}</p><p className="text-sm">{unbilled.count} order{unbilled.count === 1 ? '' : 's'}</p></div>
      </div>
      <Section title="Terms">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Billing</dt><dd>{label(a.billingCycle)}, due net {a.termsDays} days, dated by {a.invoiceDateBasis}</dd></div>
          <div><dt className="text-muted-foreground">Credit limit</dt><dd>{a.creditLimitAmount > 0 ? fmt(a.creditLimitAmount) : 'None'}</dd></div>
          <div><dt className="text-muted-foreground">Discount</dt><dd>{(a.discountBps / 100).toFixed(2)}%{a.taxExempt ? ' · tax exempt' : ''}</dd></div>
          <div><dt className="text-muted-foreground">Reference on orders</dt><dd>{a.requireReference ? `Required (${a.referenceLabel || 'PO number'})` : 'Not required'}</dd></div>
          <div><dt className="text-muted-foreground">Billing address</dt><dd>{[a.billingAddress1, a.billingAddress2, a.billingCity, a.billingRegion, a.billingPostalCode].filter(Boolean).join(', ') || 'Not set'}</dd></div>
          <div><dt className="text-muted-foreground">Billing email</dt><dd>{a.billingEmail || 'Not set'}</dd></div>
        </dl>
        {a.notes && <p className="text-sm">{a.notes}</p>}
        <details className="rounded-lg border p-3">
          <summary className="min-h-11 cursor-pointer text-sm font-medium leading-[2.75rem]">Edit terms</summary>
          <div className="pt-3"><AccountTerms account={a} priceLists={lists} /></div>
        </details>
      </Section>
      <Section title="Contacts">
        <AccountContacts accountId={a.id} contacts={a.contacts || []} />
      </Section>
      <Section title="Orders not yet invoiced">
        {!unbilled.orders.length && <p className="text-sm">Nothing waiting to be billed.</p>}
        {unbilled.orders.map((o: any) => (
          <p key={o.orderId} className="flex flex-wrap justify-between gap-2 text-sm">
            <Link className="underline" href={'/dashboard/platform/orders/' + o.orderId}>Ticket {o.ticketNumber}</Link>
            <span>{o.accountReference || ''}</span>
            <span>{fmt(o.totalAmount)}</span>
          </p>
        ))}
      </Section>
      <AccountInvoices accountId={a.id} unbilled={unbilled.orders} invoices={invoices} accountStatus={a.status} />
      <Section title="Statement">
        <p className="text-sm">Builds and sends the invoice for this account now.</p>
        <StatementsButton accountIds={[a.id]} />
      </Section>
    </Page>
  )
}
