'use client'
import { ClaimPolicy } from '../components/Policies'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { command, money } from '../lib/api'
import { Page, Notice, useStore } from '../components/Shell'
import { ActionForm, AddressFields, addressFrom, Field, SlotPicker } from '../components/Forms'
import { PaymentReturn } from './TrackingPage'

const label = (s: string) => s.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase())
const shop = (s: { name: string; phone: string; email: string } | undefined) => s && (s.phone || s.email) ? <p className="sf-muted">Questions? {s.phone && <>Call <a className="sf-link" href={`tel:${s.phone}`}>{s.phone}</a></>}{s.phone && s.email && ' or '}{s.email && <a className="sf-link" href={`mailto:${s.email}`}>{s.email}</a>}.</p> : null

type Invoice = { invoiceId: string; invoiceNumber: string; status: string; overdue: boolean; dueDate: string | null; issuedAt: string | null; periodStart: string | null; periodEnd: string | null; subtotalAmount: number; discountAmount: number; taxAmount: number; totalAmount: number; paidAmount: number; balanceAmount: number; poNumber: string; note: string; voidReason: string; publicPath: string | null }
type PublicInvoice = { invoice: Invoice; account: { name: string; accountNumber: string }; currencyCode: string; store: { name: string; phone: string; email: string }; canPay: boolean; orders: { ticketNumber: string; accountReference: string; totalAmount: number; date: string }[] }

export function InvoicePage({ token }: { token: string }) {
  const [data, setData] = useState<PublicInvoice | null>(null); const [error, setError] = useState(''); const [revision, setRevision] = useState(0)
  useEffect(() => { let on = true; command<PublicInvoice>('publicInvoice', '$token:String!', 'token:$token', { token }).then(r => on && setData(r)).catch(e => on && setError(e.message)); return () => { on = false } }, [token, revision])
  const refresh = () => setRevision(v => v + 1)
  if (!data) return <Page title="Invoice">{error ? <Notice error>{error}</Notice> : <Notice>Loading your invoice…</Notice>}</Page>
  const { invoice: i, currencyCode: cur } = data
  return <Page title={`Invoice ${i.invoiceNumber}`} intro={`${data.account.name}${data.account.accountNumber ? ` · account ${data.account.accountNumber}` : ''}`}>
    <PaymentReturn refresh={refresh} />
    <div className="sf-row"><span className="sf-status">{i.status === 'void' ? 'Void' : i.status === 'paid' ? 'Paid' : i.overdue ? 'Overdue' : label(i.status)}</span>{i.dueDate && i.status !== 'void' && <span className="sf-status">Due {i.dueDate}</span>}</div>
    {i.status === 'void' && <Notice>This invoice was cancelled{i.voidReason ? `: ${i.voidReason}` : ''}. You owe nothing on it.</Notice>}
    {i.status === 'paid' && <Notice>This invoice is paid in full. Thank you.</Notice>}
    <section className="sf-panel"><h2>Orders on this invoice</h2><table className="sf-table"><thead><tr><th>Ticket</th><th>Date</th><th>Amount</th></tr></thead><tbody>{data.orders.map(o => <tr key={o.ticketNumber}><td>#{o.ticketNumber}{o.accountReference && <small className="sf-muted" style={{ display: 'block' }}>{o.accountReference}</small>}</td><td>{o.date}</td><td>{money(o.totalAmount, cur)}</td></tr>)}</tbody></table>
      <table className="sf-table"><tbody>
        <tr><td>Subtotal</td><td>{money(i.subtotalAmount, cur)}</td></tr>
        {i.discountAmount > 0 && <tr><td>Discount</td><td>-{money(i.discountAmount, cur)}</td></tr>}
        <tr><td>Tax</td><td>{money(i.taxAmount, cur)}</td></tr>
        <tr><td><strong>Total</strong></td><td><strong>{money(i.totalAmount, cur)}</strong></td></tr>
        <tr><td>Paid</td><td>{money(i.paidAmount, cur)}</td></tr>
        <tr><td><strong>Balance</strong></td><td><strong>{money(i.balanceAmount, cur)}</strong></td></tr>
      </tbody></table>
      {i.poNumber && <p className="sf-muted">Purchase order {i.poNumber}</p>}{i.note && <p>{i.note}</p>}</section>
    {data.canPay && i.balanceAmount > 0 && <ActionForm label="Pay invoice" action={async () => { const r = await command<{ url: string }>('payInvoiceByToken', '$token:String!', 'token:$token', { token }, true); window.location.assign(r.url) }} />}
    {shop(data.store)}
  </Page>
}

type Claim = { claimId: string; number: string; status: string; kind: string; ticketNumber: string; orderTotalAmount: number; customerStatement: string; offeredAmount: number | null; settledAmount: number | null; method: string; waiveOrderCharges: boolean; denialReason: string; canAccept: boolean; currencyCode: string; lines: { lineId: string; piece: string | null; description: string; replacementCostAmount: number; condition: string; amount: number }[] }
const CLAIM_TEXT: Record<string, string> = { open: 'We have your claim and will look into it.', investigating: 'We are looking into your claim.', offered: 'We have made you an offer.', accepted: 'You accepted our offer. We will settle it with you shortly.', rejected_by_customer: 'You turned down our offer. We will be in touch.', denied: 'We could not approve this claim.', settled: 'This claim is settled.', withdrawn: 'This claim was withdrawn.' }

export function ClaimPage({ token }: { token: string }) {
  const [data, setData] = useState<{ claim: Claim; store: { name: string; phone: string; email: string } } | null>(null); const [error, setError] = useState(''); const [revision, setRevision] = useState(0)
  useEffect(() => { let on = true; command<{ claim: Claim; store: { name: string; phone: string; email: string } }>('publicClaim', '$token:String!', 'token:$token', { token }).then(r => on && setData(r)).catch(e => on && setError(e.message)); return () => { on = false } }, [token, revision])
  const refresh = () => setRevision(v => v + 1)
  if (!data) return <Page title="Your claim">{error ? <Notice error>{error}</Notice> : <Notice>Loading your claim…</Notice>}</Page>
  const c = data.claim
  const answer = (field: 'acceptClaimOffer' | 'rejectClaimOffer') => () => command(field, '$token:String!', 'token:$token', { token }, true)
  return <Page title={`Claim ${c.number}`} intro={`Ticket #${c.ticketNumber}`}>
    <div className="sf-row"><span className="sf-status">{label(c.status)}</span></div>
    <Notice>{CLAIM_TEXT[c.status] || label(c.status)}</Notice>
    <ClaimPolicy />
    {c.customerStatement && <section className="sf-panel"><h2>What you told us</h2><p>{c.customerStatement}</p></section>}
    {c.lines.length > 0 && <section className="sf-panel"><h2>Pieces</h2><table className="sf-table"><thead><tr><th>Piece</th><th>Offered</th></tr></thead><tbody>{c.lines.map(l => <tr key={l.lineId}><td>{l.description || l.piece || 'Piece'}{l.condition && <small className="sf-muted" style={{ display: 'block' }}>{label(l.condition)}</small>}</td><td>{money(l.amount, c.currencyCode)}</td></tr>)}</tbody></table></section>}
    {c.offeredAmount != null && ['offered', 'accepted', 'settled', 'rejected_by_customer'].includes(c.status) && <section className="sf-panel"><h2>Our offer</h2><p><strong>{money(c.offeredAmount, c.currencyCode)}</strong>{c.method && <> by {label(c.method).toLowerCase()}</>}</p>{c.waiveOrderCharges && <p>We will also waive the charges on this order.</p>}{c.settledAmount != null && c.status === 'settled' && <p>Settled: {money(c.settledAmount, c.currencyCode)}</p>}</section>}
    {c.status === 'denied' && c.denialReason && <section className="sf-panel"><h2>Why</h2><p>{c.denialReason}</p></section>}
    {c.canAccept && <div className="sf-actions"><ActionForm label="Accept offer" onDone={refresh} doneText={() => 'Thank you. We have your answer.'} action={answer('acceptClaimOffer')} /><ActionForm label="Decline" onDone={refresh} doneText={() => 'We have your answer and will be in touch.'} action={answer('rejectClaimOffer')} /></div>}
    {shop(data.store)}
  </Page>
}

type Account = { account: { accountId: string; accountNumber: string; name: string; status: string; termsDays: number; billingCycle: string; requireReference: boolean; referenceLabel: string; balanceAmount: number | null; creditLimitAmount: number | null }; can: { place: boolean; view: boolean; pay: boolean }; currencyCode: string; invoices: Invoice[]; orders: { orderId: string; ticketNumber: string; status: string; accountReference: string; totalAmount: number; invoiced: boolean; promisedAt: string | null }[] }

/** The business account of a signed-in customer. Null when the login has none. */
export function useMyAccount(enabled = true) {
  const [account, setAccount] = useState<Account | null>(null); const [error, setError] = useState(''); const [loaded, setLoaded] = useState(false); const [revision, setRevision] = useState(0)
  useEffect(() => { if (!enabled) return; let on = true; command<Account>('myAccount').then(r => { if (on) { setAccount(r); setError('') } }).catch(e => { if (on) setError(e.message) }).finally(() => on && setLoaded(true)); return () => { on = false } }, [enabled, revision])
  return { account, error, loaded, refresh: () => setRevision(v => v + 1) }
}

export function BusinessAccountPage() {
  const store = useStore(); const { account: a, error, loaded, refresh } = useMyAccount()
  const [show, setShow] = useState(false)
  if (!a) return <Page title="Business account"><PaymentReturn refresh={refresh} />{!loaded ? <Notice>Loading your business account…</Notice> : <Notice error>{error || 'Your login is not linked to a business account.'}</Notice>}<Link className="sf-link" href="/account">Back to your account</Link></Page>
  const cur = a.currencyCode
  return <Page title="Business account" intro={`${a.account.name} · account ${a.account.accountNumber}`}>
    <PaymentReturn refresh={refresh} />
    <nav className="sf-account-nav" aria-label="Account"><Link href="/account">Your account</Link><Link href="/account/business" aria-current="page">Business account</Link></nav>
    {a.account.status !== 'active' && <Notice>This account is {a.account.status.replaceAll('_', ' ')}. Please call us{store?.phone ? ` on ${store.phone}` : ''}.</Notice>}
    <section className="sf-panel"><h2>Summary</h2><table className="sf-table"><tbody>
      {a.account.balanceAmount != null && <tr><td>Balance owing</td><td>{money(a.account.balanceAmount, cur)}</td></tr>}
      {a.account.creditLimitAmount != null && a.account.creditLimitAmount > 0 && <tr><td>Credit limit</td><td>{money(a.account.creditLimitAmount, cur)}</td></tr>}
      <tr><td>Payment terms</td><td>{a.account.termsDays} days</td></tr><tr><td>Billing</td><td>{label(a.account.billingCycle)}</td></tr></tbody></table></section>
    {a.can.place && a.account.status === 'active' && <section className="sf-panel"><h2>Place an account order</h2>{!show ? <button className="sf-primary" onClick={() => setShow(true)}>Book a pickup on the account</button> : <ActionForm label="Book pickup" doneText={r => { const x = r as { ticketNumber?: string }; return `Pickup booked${x?.ticketNumber ? `, ticket #${x.ticketNumber}` : ''}.` }} onDone={refresh} action={async (f, key) => {
      const [date, slotId] = String(f.get('window') || '').split('|')
      return command('placeAccountOrder', '$input:MyPickupInput!,$accountReference:String,$idempotencyKey:String!', 'input:$input,accountReference:$accountReference,idempotencyKey:$idempotencyKey', { input: { address: addressFrom(f), slotId, date, bagCount: Number(f.get('bagCount') || 1), customerNote: String(f.get('customerNote') || ''), servicesRequested: f.getAll('services'), idempotencyKey: key }, accountReference: String(f.get('accountReference') || ''), idempotencyKey: key }, true)
    }}><SlotPicker /><h2>Collection address</h2><AddressFields />
      <Field name="accountReference" label={a.account.referenceLabel || 'Reference'} required={a.account.requireReference} />
      <fieldset><legend>Services requested</legend>{store?.services.map(s => <label key={s.slug}><input type="checkbox" name="services" value={s.slug} />{s.name}</label>)}</fieldset>
      <Field name="bagCount" label="Number of bags" type="number" value={1} /><Field name="customerNote" label="Anything we should know?" /></ActionForm>}</section>}
    {a.can.view && <section className="sf-panel"><h2>Invoices</h2>{a.invoices.length ? <table className="sf-table"><thead><tr><th>Invoice</th><th>Due</th><th>Balance</th><th></th></tr></thead><tbody>{a.invoices.map(i => <tr key={i.invoiceId}><td>{i.publicPath ? <Link className="sf-link" href={i.publicPath}>{i.invoiceNumber}</Link> : i.invoiceNumber}<small className="sf-muted" style={{ display: 'block' }}>{i.overdue ? 'Overdue' : label(i.status)} · {money(i.totalAmount, cur)}</small></td><td>{i.dueDate || ''}</td><td>{money(i.balanceAmount, cur)}</td><td>{a.can.pay && i.balanceAmount > 0 && i.status !== 'void' && <ActionForm label="Pay invoice" action={async () => { const r = await command<{ url: string }>('payMyInvoice', '$invoiceId:ID!', 'invoiceId:$invoiceId', { invoiceId: i.invoiceId }, true); window.location.assign(r.url) }} />}</td></tr>)}</tbody></table> : <p>No invoices yet.</p>}{!a.can.pay && a.invoices.some(i => i.balanceAmount > 0) && <p className="sf-muted">Your login can read invoices but not pay them. Ask the account holder{store?.phone ? ` or call ${store.phone}` : ''}.</p>}</section>}
    <section className="sf-panel"><h2>Account orders</h2>{a.orders.length ? <table className="sf-table"><thead><tr><th>Ticket</th><th>Status</th><th>Total</th></tr></thead><tbody>{a.orders.map(o => <tr key={o.orderId}><td><Link className="sf-link" href={`/account/orders/${o.orderId}`}>#{o.ticketNumber}</Link>{o.accountReference && <small className="sf-muted" style={{ display: 'block' }}>{o.accountReference}</small>}</td><td>{label(o.status)}{o.invoiced && <small className="sf-muted" style={{ display: 'block' }}>Invoiced</small>}</td><td>{money(o.totalAmount, cur)}</td></tr>)}</tbody></table> : <p>No orders yet.</p>}</section>
  </Page>
}
