'use client'
import { useRouter } from 'next/navigation'
import { Textarea } from '@/components/ui/textarea'
import { Choice, Field, Input, inputClass } from '../lib/ui'
import { Act, cents, dollars } from './Act'

export const KINDS: [string, string][] = [['hotel', 'Hotel'], ['restaurant', 'Restaurant'], ['office', 'Office'], ['drop_store', 'Drop store'], ['other', 'Other']]
const CYCLES: [string, string][] = [['per_order', 'Each order'], ['weekly', 'Weekly'], ['biweekly', 'Every two weeks'], ['monthly', 'Monthly']]
const BASES: [string, string][] = [['ready', 'Ready date'], ['created', 'Order date'], ['completed', 'Collected date']]
const STATUSES: [string, string][] = [['active', 'Active'], ['on_hold', 'On hold'], ['closed', 'Closed']]

const text = (f: FormData, k: string) => String(f.get(k) ?? '')

/** Create an account (no `account`) or edit its terms. Sends every field on the form; the command changes what differs. */
export function AccountTerms({ account: a, priceLists = [] }: { account?: any; priceLists?: { id: string; name: string }[] }) {
  const router = useRouter()
  const editing = Boolean(a?.id)
  return (
    <Act
      op="saveBusinessAccount"
      refresh={editing}
      label={editing ? 'Save terms' : 'Create account'}
      values={(f) => ({
        input: {
          ...(editing ? { id: a.id } : {}),
          name: text(f, 'name'), kind: text(f, 'kind'), status: editing ? text(f, 'status') : undefined,
          billingEmail: text(f, 'billingEmail'), billingAddress1: text(f, 'billingAddress1'), billingAddress2: text(f, 'billingAddress2'),
          billingCity: text(f, 'billingCity'), billingRegion: text(f, 'billingRegion'), billingPostalCode: text(f, 'billingPostalCode'),
          billingCycle: text(f, 'billingCycle'), termsDays: Number(text(f, 'termsDays') || 0), invoiceDateBasis: text(f, 'invoiceDateBasis'),
          creditLimitAmount: cents(f, 'creditLimit'), discountBps: Math.round(Number(text(f, 'discount') || 0) * 100),
          taxExempt: f.get('taxExempt') === 'on', taxExemptNote: text(f, 'taxExemptNote'),
          requireReference: f.get('requireReference') === 'on', referenceLabel: text(f, 'referenceLabel'), notes: text(f, 'notes'),
          ...(priceLists.length ? { priceListId: priceLists.some((l) => l.id === text(f, 'priceListId')) ? text(f, 'priceListId') : null } : {}),
        },
      })}
      say={(d) => (d.created ? `Account ${d.accountNumber} created.` : 'Terms saved.')}
      after={(d) => { if (d.created) router.push('/dashboard/platform/accounts/' + d.accountId) }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Account name"><Input className={inputClass} name="name" required defaultValue={a?.name || ''} /></Field>
        <Field label="Kind">
          <Choice name="kind" defaultValue={a?.kind || 'office'}>{KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Choice>
        </Field>
        {editing && (
          <Field label="Status">
            <Choice name="status" defaultValue={a.status}>{STATUSES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Choice>
          </Field>
        )}
        <Field label="Billing email"><Input className={inputClass} name="billingEmail" type="email" defaultValue={a?.billingEmail || ''} /></Field>
        <Field label="Billing street"><Input className={inputClass} name="billingAddress1" defaultValue={a?.billingAddress1 || ''} /></Field>
        <Field label="Suite or floor"><Input className={inputClass} name="billingAddress2" defaultValue={a?.billingAddress2 || ''} /></Field>
        <Field label="City"><Input className={inputClass} name="billingCity" defaultValue={a?.billingCity || ''} /></Field>
        <Field label="State / region"><Input className={inputClass} name="billingRegion" defaultValue={a?.billingRegion || ''} /></Field>
        <Field label="Postal code"><Input className={inputClass} name="billingPostalCode" defaultValue={a?.billingPostalCode || ''} /></Field>
        <Field label="Billed">
          <Choice name="billingCycle" defaultValue={a?.billingCycle || 'monthly'}>{CYCLES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Choice>
        </Field>
        <Field label="Due after (days)"><Input className={inputClass} name="termsDays" type="number" min={0} max={365} defaultValue={a?.termsDays ?? 30} /></Field>
        <Field label="Orders dated by">
          <Choice name="invoiceDateBasis" defaultValue={a?.invoiceDateBasis || 'ready'}>{BASES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Choice>
        </Field>
        <Field label="Credit limit (0 for none)"><Input className={inputClass} name="creditLimit" type="number" min={0} step="0.01" defaultValue={a ? dollars(a.creditLimitAmount || 0) : '0.00'} /></Field>
        <Field label="Discount (%)"><Input className={inputClass} name="discount" type="number" min={0} max={100} step="0.01" defaultValue={a ? (a.discountBps / 100).toFixed(2) : '0'} /></Field>
        {priceLists.length > 0 && (
          <Field label="Price list">
            <Choice name="priceListId" defaultValue={a?.priceListId || ''}>
              {[<option key="" value="">Store default</option>, ...priceLists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)]}
            </Choice>
          </Field>
        )}
        <Field label="Reference name on orders"><Input className={inputClass} name="referenceLabel" defaultValue={a?.referenceLabel || 'Room'} /></Field>
        <Field label="Tax exemption note"><Input className={inputClass} name="taxExemptNote" defaultValue={a?.taxExemptNote || ''} /></Field>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" name="requireReference" defaultChecked={Boolean(a?.requireReference)} /> Every order needs a reference</label>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" name="taxExempt" defaultChecked={Boolean(a?.taxExempt)} /> Tax exempt</label>
      </div>
      <Field label="Notes"><Textarea className={inputClass} name="notes" defaultValue={a?.notes || ''} /></Field>
    </Act>
  )
}
