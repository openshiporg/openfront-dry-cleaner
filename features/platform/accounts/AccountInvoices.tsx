'use client'
import Link from 'next/link'
import { Input, Choice, Field, Section, Status, inputClass, label, useFormat } from '../lib/ui'
import { Act, cents, dollars } from './Act'

type Invoice = any
const TENDERS = ['cash', 'check', 'card_external', 'bank_transfer']

export function AccountInvoices({ accountId, unbilled, invoices }: { accountId: string; unbilled: any[]; invoices: Invoice[]; accountStatus: string }) {
  const { money } = useFormat()
  return (
    <Section title="Invoices">
      {unbilled.length > 0 && (
        <div className="rounded-lg border p-4">
          <h3 className="mb-3 font-semibold">Build an invoice</h3>
          <Act
            op="buildInvoice"
            vars={{ accountId }}
            label="Build invoice"
            values={(f) => ({ through: String(f.get('through') || '') || undefined, poNumber: String(f.get('poNumber') || ''), note: String(f.get('note') || '') })}
            say={(d) => `Draft built from ${d.orderCount} order${d.orderCount === 1 ? '' : 's'}, ${money(d.totalAmount)}. Issue it below.`}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Orders through (optional)"><Input className={inputClass} name="through" type="date" /></Field>
              <Field label="PO number"><Input className={inputClass} name="poNumber" /></Field>
              <Field label="Note"><Input className={inputClass} name="note" /></Field>
            </div>
          </Act>
        </div>
      )}
      {!invoices.length && <p className="text-sm">No invoices yet.</p>}
      {invoices.map((i) => (
        <article key={i.invoiceId} className="grid gap-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b>{i.invoiceNumber || 'Draft invoice'}</b>
            <span className="flex items-center gap-2">
              <Status value={i.overdue ? 'overdue' : i.status} />
              <span className="font-semibold">{money(i.totalAmount)}</span>
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {i.periodStart ? `${i.periodStart} to ${i.periodEnd}` : ''}
            {i.dueDate ? ` · due ${i.dueDate}` : ''} · paid {money(i.paidAmount)} · balance {money(i.balanceAmount)}
            {i.poNumber ? ` · PO ${i.poNumber}` : ''}
            {i.sentAt ? ' · sent' : i.status !== 'draft' && i.status !== 'void' ? ' · not sent yet' : ''}
          </p>
          {i.voidReason && <p className="text-sm">Voided: {i.voidReason}</p>}
          {i.orders?.length > 0 && (
            <details className="rounded-md border px-3" data-testid="invoice-orders">
              <summary className="min-h-11 cursor-pointer text-sm leading-[2.75rem]">{i.orders.length} order{i.orders.length === 1 ? '' : 's'} on this invoice</summary>
              <ul className="grid gap-1 pb-3 text-sm">
                {i.orders.map((o: any) => (
                  <li key={o.orderId} className="flex flex-wrap justify-between gap-2">
                    <Link className="underline" href={'/dashboard/platform/orders/' + o.orderId}>Ticket {o.ticketNumber}</Link>
                    <span>{o.accountReference || ''}</span>
                    <span>{label(o.status)}</span>
                    <span>{money(o.totalAmount)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap items-start gap-3">
            <a className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm underline" href={i.printPath} target="_blank" rel="noreferrer">Print invoice</a>
            {i.status === 'draft' && <Act compact op="issueInvoice" vars={{ invoiceId: i.invoiceId, send: true }} label="Issue and send" />}
            {['open', 'partially_paid', 'paid'].includes(i.status) && <Act compact op="sendInvoice" vars={{ invoiceId: i.invoiceId }} label="Send again" say={() => 'Sent to the billing address and the contacts who read invoices.'} />}
          </div>
          {['open', 'partially_paid'].includes(i.status) && (
            <div className="rounded-lg border p-3">
              <h4 className="mb-2 text-sm font-semibold">Record a payment</h4>
              <Act
                op="recordInvoicePayment"
                vars={{ invoiceId: i.invoiceId }}
                idempotent
                label="Record payment"
                values={(f) => ({ tender: String(f.get('tender') || 'check'), amount: cents(f, 'amount'), reference: String(f.get('reference') || '') })}
                say={(d) => `Payment ${d.number} recorded. Invoice is ${label(d.invoiceStatus)}, balance ${money(d.balanceAmount)}.`}
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="How paid">
                    <Choice name="tender" defaultValue="check">
                      {TENDERS.map((t) => <option key={t} value={t}>{label(t)}</option>)}
                    </Choice>
                  </Field>
                  <Field label="Amount"><Input className={inputClass} name="amount" type="number" step="0.01" min="0.01" max={i.balanceAmount / 100} defaultValue={dollars(i.balanceAmount)} required /></Field>
                  <Field label="Reference (check number)"><Input className={inputClass} name="reference" /></Field>
                </div>
              </Act>
            </div>
          )}
          {['draft', 'open'].includes(i.status) && i.paidAmount === 0 && (
            <details className="rounded-lg border p-3">
              <summary className="min-h-11 cursor-pointer text-sm leading-[2.75rem]">Void this invoice</summary>
              <Act
                op="voidInvoice"
                vars={{ invoiceId: i.invoiceId }}
                label="Void invoice"
                values={(f) => ({ reason: String(f.get('reason') || '') })}
                approval={i.status === 'open' ? { action: 'void_invoice', subjectId: i.invoiceId, amount: i.totalAmount, reason: (f) => String(f.get('reason') || '') } : undefined}
              >
                <Field label="Reason"><Input className={inputClass} name="reason" required minLength={3} /></Field>
              </Act>
            </details>
          )}
        </article>
      ))}
    </Section>
  )
}
