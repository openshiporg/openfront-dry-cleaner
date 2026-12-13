import Link from 'next/link'
import { Page } from '../shell/Page'
import { Section, Status } from '../lib/ui'
import { money, label } from '../lib/format'
import { readOp } from './ops'
import { ClaimActions } from './ClaimActions'
import { ClaimLink } from './ClaimLink'

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [r, status] = await Promise.all([readOp('claimDetail', { claimId: id }), readOp('setupStatus')])
  const order = r.success ? await readOp('orderDetail', { id: r.data.orderId }) : null
  const s = status.data || {}
  if (!r.success) return <Page title="Claim" settings={s} error={r.error} />
  const c = r.data
  const fmt = (n: number) => money(n, c.currencyCode || s.currencyCode || 'USD', s.locale || 'en-US')
  return (
    <Page title={'Claim ' + c.number} settings={s}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Status value={c.status} />
        <span>{label(c.kind)}</span>
        <span>{c.customerName}</span>
        <Link className="underline" href={'/dashboard/platform/orders/' + c.orderId}>Ticket {c.ticketNumber}</Link>
        <Link className="underline" href="/dashboard/platform/issues">All issues and claims</Link>
      </div>
      <Section title="What the customer says">
        <p className="text-sm">{c.customerStatement || 'No statement.'}</p>
        {c.issue && <p className="text-sm text-muted-foreground">Issue: {label(c.issue.kind)}{c.issue.description ? ' · ' + c.issue.description : ''}</p>}
      </Section>
      <Section title="Pieces">
        {!c.pieces.length && <p className="text-sm">No pieces named on this claim.</p>}
        {c.pieces.map((p: any) => (
          <div key={p.id} className="grid gap-1 rounded border p-3 text-sm">
            <b>{p.code} · {p.description}</b>
            {p.conditionText && <span>Condition at intake: {p.conditionText}</span>}
            {Array.isArray(p.conditionNotes) && p.conditionNotes.length > 0 && <span>Intake notes: {p.conditionNotes.join(', ')}</span>}
            <span className="flex flex-wrap gap-2">
              {c.photos.filter((ph: any) => ph.garmentId === p.id).map((ph: any) => (
                <a key={ph.id} href={ph.url} target="_blank" rel="noreferrer" className="underline">{label(ph.kind)} photo</a>
              ))}
            </span>
          </div>
        ))}
        {c.photos.filter((ph: any) => !ph.garmentId).length > 0 && (
          <p className="text-sm">Other photos: {c.photos.filter((ph: any) => !ph.garmentId).map((ph: any) => <a key={ph.id} href={ph.url} target="_blank" rel="noreferrer" className="mr-3 underline">{label(ph.kind)}{ph.byCustomer ? ' (customer)' : ''}</a>)}</p>
        )}
      </Section>
      <Section title="Valuation and offer">
        {!c.lines.length && <p className="text-sm">No valuation yet.</p>}
        {c.lines.map((l: any) => (
          <p key={l.lineId} className="flex flex-wrap justify-between gap-2 border-b pb-2 text-sm">
            <span>{l.piece ? l.piece + ' · ' : ''}{l.description}{l.ageMonths != null ? ` · ${l.ageMonths} months old` : ''}{l.lifeExpectancyYears ? ` · ${l.lifeExpectancyYears} year life` : ''} · {label(l.condition)} · straight line {l.straightLinePct}% · cleaner pays {l.adjustmentPct}% of {fmt(l.replacementCostAmount)}</span>
            <b>{fmt(l.amount)}</b>
          </p>
        ))}
        {c.offeredAmount > 0 || c.waiveOrderCharges ? (
          <p className="text-sm">
            Offered {fmt(c.offeredAmount)} by {label(c.method)}{c.waiveOrderCharges ? ', order charges waived' : ''}.
            {c.acceptedAt ? ` Accepted ${c.acceptedVia === 'phone' ? 'by phone' : c.acceptedVia === 'in_person' ? 'in person' : 'online'}.` : ''}
            {c.settledAt ? ` Settled ${fmt(c.settledAmount)}.` : ''}
          </p>
        ) : null}
        {c.denialReason && <p className="text-sm">Denied: {c.denialReason}</p>}
      </Section>
      {c.publicPath && (
        <Section title="Customer's claim page">
          <p className="text-sm">The customer follows the claim here, reads the claims rules and answers an offer. Send them this link.</p>
          <ClaimLink path={c.publicPath} />
        </Section>
      )}
      <Section title="Payments on this order">
        {!c.payments?.length && <p className="text-sm">No payments on this order. A refund to a payment is not possible; settle by credit, cash or check.</p>}
        {c.payments?.map((p: any) => (
          <p key={p.paymentId} className="flex flex-wrap justify-between gap-2 border-b pb-2 text-sm" data-testid="claim-payment">
            <span>{p.number} · {label(p.tender)} · {label(p.status)}{p.capturedAt ? ' · ' + new Intl.DateTimeFormat(s.locale || 'en-US', { timeZone: s.timezone || 'America/New_York', dateStyle: 'medium' }).format(new Date(p.capturedAt)) : ''}</span>
            <span>{fmt(p.onThisOrderAmount)} on this order · <b>{fmt(p.refundableOnThisOrderAmount)} can be refunded</b>{p.canRefundToCard ? ' to the card' : ''}</span>
          </p>
        ))}
      </Section>
      {c.claimPolicyText && (
        <details className="rounded-lg border p-4">
          <summary className="min-h-11 cursor-pointer text-sm font-medium leading-[2.75rem]">Your claims rules (what the customer sees)</summary>
          <p className="whitespace-pre-line pt-2 text-sm">{c.claimPolicyText}</p>
        </details>
      )}
      <ClaimActions
        claim={c}
        garments={(order?.data?.order?.garments || []).map((g: any) => ({ id: g.id, code: g.code, description: g.description }))}
        allPayments={(c.payments || []).filter((p: any) => p.refundableOnThisOrderAmount > 0).map((p: any) => ({ id: p.paymentId, number: p.number, tender: p.tender, amount: p.refundableOnThisOrderAmount }))}
      />
    </Page>
  )
}
