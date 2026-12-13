'use client'
import { useState } from 'react'
import { Choice, Field, Input, Section, inputClass, label, useFormat } from '../lib/ui'
import { Act, cents, dollars } from './Act'

type Piece = { id: string; code: string; description: string }
type Pay = { id: string; number: string; tender: string; amount: number }
const METHODS = ['account_credit', 'refund_to_payment', 'cash', 'check']
const WORKING = ['open', 'investigating', 'offered', 'rejected_by_customer']

export function ClaimActions({ claim: c, garments, allPayments }: { claim: any; garments: Piece[]; allPayments: Pay[] }) {
  const { money } = useFormat()
  const [method, setMethod] = useState(c.method && c.method !== 'none' ? c.method : 'account_credit')
  const rows: Piece[] = c.lines.length ? c.lines.filter((l: any) => l.garmentId).map((l: any) => ({ id: l.garmentId, code: l.piece, description: l.description })) : c.pieces.length ? c.pieces.map((p: any) => ({ id: p.id, code: p.code, description: p.description })) : garments
  const priorLine = (id: string) => c.lines.find((l: any) => l.garmentId === id)
  return (
    <>
      {['open', 'investigating', 'rejected_by_customer'].includes(c.status) && (
        <Section title="Investigate">
          <Act op="investigateClaim" vars={{ claimId: c.claimId }} label="Save investigation" values={(f) => ({ notes: String(f.get('notes') || ''), responsibility: String(f.get('responsibility') || 'undetermined') })}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Notes"><Input className={inputClass} name="notes" defaultValue={c.investigationNotes || ''} /></Field>
              <Field label="Who is responsible">
                <Choice name="responsibility" defaultValue={c.responsibility || 'undetermined'}>
                  {['undetermined', 'cleaner', 'manufacturer', 'customer', 'pre_existing'].map((r) => <option key={r} value={r}>{label(r)}</option>)}
                </Choice>
              </Field>
            </div>
          </Act>
        </Section>
      )}
      {['open', 'investigating', 'offered', 'rejected_by_customer'].includes(c.status) && (
        <Section title={c.status === 'offered' ? 'Change the offer' : 'Value the pieces and make an offer'}>
          <p className="text-sm">A manager makes the offer. The straight-line figure is a starting point; the percent or the amount you type decides what is offered.</p>
          <Act
            op="offerClaimSettlement"
            vars={{ claimId: c.claimId }}
            label="Send offer"
            values={(f) => ({
              method,
              waiveOrderCharges: f.get('waive') === 'on',
              lines: rows.filter((g) => f.get('use_' + g.id) === 'on').map((g) => {
                const age = String(f.get('age_' + g.id) || ''), life = String(f.get('life_' + g.id) || ''), amount = String(f.get('amount_' + g.id) || '')
                return {
                  garmentId: g.id,
                  replacementCostAmount: cents(f, 'cost_' + g.id),
                  ...(age ? { ageMonths: Number(age) } : {}),
                  ...(life ? { lifeExpectancyYears: Number(life) } : {}),
                  condition: String(f.get('cond_' + g.id) || 'average'),
                  adjustmentPct: Number(f.get('pct_' + g.id) || 100),
                  ...(amount ? { amount: Math.round(Number(amount) * 100) } : {}),
                }
              }),
            })}
            approval={undefined}
          >
            {rows.map((g) => {
              const p = priorLine(g.id)
              return (
                <fieldset key={g.id} className="grid gap-3 rounded-lg border p-3">
                  <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                    <input type="checkbox" name={'use_' + g.id} className="size-5" defaultChecked /> {g.code} · {g.description}
                  </label>
                  <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <Field label="Replacement cost"><Input className={inputClass} name={'cost_' + g.id} type="number" step="0.01" min="0" defaultValue={p ? dollars(p.replacementCostAmount) : ''} /></Field>
                    <Field label="Age (months)"><Input className={inputClass} name={'age_' + g.id} type="number" min="0" defaultValue={p?.ageMonths ?? ''} /></Field>
                    <Field label="Life (years)"><Input className={inputClass} name={'life_' + g.id} type="number" min="1" defaultValue={p?.lifeExpectancyYears ?? ''} /></Field>
                    <Field label="Condition">
                      <Choice name={'cond_' + g.id} defaultValue={p?.condition || 'average'}>
                        {['excellent', 'average', 'poor'].map((x) => <option key={x} value={x}>{label(x)}</option>)}
                      </Choice>
                    </Field>
                    <Field label="Cleaner pays (%)"><Input className={inputClass} name={'pct_' + g.id} type="number" min="0" max="100" defaultValue={p?.adjustmentPct ?? 100} /></Field>
                    <Field label="Or an amount"><Input className={inputClass} name={'amount_' + g.id} type="number" step="0.01" min="0" /></Field>
                  </div>
                </fieldset>
              )
            })}
            {!rows.length && <p className="text-sm">There are no pieces to value. You can still waive the order charges.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Pay the customer by">
                <Choice value={method} onChange={(e) => setMethod(e.target.value)}>
                  {METHODS.map((m) => <option key={m} value={m}>{label(m)}</option>)}
                </Choice>
              </Field>
              <label className="flex min-h-11 items-center gap-3 self-end text-sm">
                <input type="checkbox" name="waive" className="size-5" defaultChecked={c.waiveOrderCharges} /> Waive the order charges
              </label>
            </div>
          </Act>
        </Section>
      )}
      {c.status === 'offered' && (
        <Section title={`Answer to the offer of ${money(c.offeredAmount)}`}>
          <Act op="recordClaimAcceptance" vars={{ claimId: c.claimId }} label="Record acceptance" values={(f) => ({ via: String(f.get('via') || 'in_person'), note: String(f.get('note') || '') })}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Accepted">
                <Choice name="via" defaultValue="in_person"><option value="in_person">In person</option><option value="phone">By phone</option></Choice>
              </Field>
              <Field label="Note"><Input className={inputClass} name="note" /></Field>
            </div>
          </Act>
        </Section>
      )}
      {c.status === 'accepted' && (
        <Section title={`Settle: ${money(c.offeredAmount)} by ${label(c.method)}`}>
          <p className="text-sm">Pays once. A second press changes nothing.</p>
          <Act
            op="settleClaim"
            vars={{ claimId: c.claimId }}
            label="Settle claim"
            values={(f) => ({ paymentId: String(f.get('paymentId') || '') || undefined, reference: String(f.get('reference') || '') })}
            approval={c.method === 'refund_to_payment' ? { action: 'refund', subjectId: undefined, amount: c.offeredAmount } : { action: 'credit_adjust', subjectId: c.claimId, amount: c.offeredAmount }}
          >
            {c.method === 'refund_to_payment' && c.offeredAmount > 0 && !allPayments.length && <p className="text-sm">No payment on this order has money left to refund. Change the offer to another way of paying.</p>}
            {c.method === 'refund_to_payment' && c.offeredAmount > 0 && allPayments.length > 0 && (
              <Field label="Refund to this payment">
                <Choice name="paymentId" defaultValue={allPayments[0]?.id}>
                  {allPayments.map((p) => <option key={p.id} value={p.id}>{p.number} · {label(p.tender)} · {money(p.amount)} refundable</option>)}
                </Choice>
              </Field>
            )}
            <Field label="Reference (optional)"><Input className={inputClass} name="reference" /></Field>
          </Act>
        </Section>
      )}
      {WORKING.includes(c.status) && (
        <Section title="Deny or withdraw">
          <div className="grid gap-4 md:grid-cols-2">
            <Act op="denyClaim" vars={{ claimId: c.claimId }} label="Deny claim" values={(f) => ({ reason: String(f.get('reason') || '') })}>
              <Field label="Reason (the customer is sent this)"><Input className={inputClass} name="reason" required minLength={3} /></Field>
            </Act>
            <Act op="withdrawClaim" vars={{ claimId: c.claimId }} label="Withdraw claim" values={(f) => ({ reason: String(f.get('reason') || '') })}>
              <Field label="Reason (optional)"><Input className={inputClass} name="reason" /></Field>
            </Act>
          </div>
        </Section>
      )}
    </>
  )
}
