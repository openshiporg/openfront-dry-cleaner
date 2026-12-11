'use client'
import { useState } from 'react'
import { Amount, cents, MoneyAction, Reason } from '../money/MoneyAction'
import { Field, Input, Section, Status, label, useFormat } from '../lib/ui'
export function DayClose({ data: d, settings: s }: { data: any; settings: any }) {
  const { money, date } = useFormat()
  const [count, setCount] = useState('')
  const vars = { locationId: d.locationId, businessDate: d.businessDate }
  const open = d.status !== 'closed'
  return (
    <div className="grid gap-4">
      <form className="flex flex-wrap items-end gap-3">
        <label className="grid gap-2">
          Store
          <select
            name="locationId"
            defaultValue={d.locationId}
            className="h-11 rounded border bg-background px-3"
          >
            {s.locations?.map((l: any) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <Field label="Business date">
          <Input name="businessDate" type="date" defaultValue={d.businessDate} />
        </Field>
        <button className="h-11 rounded border px-4">Apply</button>
      </form>
      <Status value={d.status} />
      <Section title={'Expected by tender · ' + d.businessDate}>
        {Object.entries(d.expected.byTender).map(([t, v]: [string, any]) => (
          <p key={t}>
            {label(t)} · {v.count} payments · {money(v.amount)} · Tips {money(v.tipAmount)}
          </p>
        ))}
        {!Object.keys(d.expected.byTender).length && <p>No payments this day.</p>}
        {Object.entries(d.expected.refundsByMethod).map(([t, v]: [string, any]) => (
          <p key={t}>
            {label(t)} refunds · {v.count} · {money(v.amount)}
          </p>
        ))}
        <p>Payouts {money(d.expected.payoutsAmount)}</p>
        <p className="text-2xl font-semibold">
          Expected cash {money(d.expected.expectedCashAmount)}
        </p>
        <p>{d.expected.undecidedCardCharges} card charges awaiting a final outcome</p>
      </Section>
      <Section title="Drawer payouts">
        {d.payouts.map((p: any) => (
          <p key={p.id}>
            {money(p.amount)} · {p.reason} · {date(p.at)} · {p.by?.name}
          </p>
        ))}
        {open && (
          <MoneyAction
            op="recordDrawerPayout"
            vars={{ locationId: d.locationId }}
            idempotent
            label="Record drawer payout"
            approval={{ action: 'drawer_payout' }}
            values={(f) => ({ amount: cents(f), reason: String(f.get('reason')) })}
          >
            <Amount />
            <Reason />
          </MoneyAction>
        )}
      </Section>
      {open ? (
        <Section title="Count and close">
          <MoneyAction
            op="closeDay"
            vars={vars}
            label="Close day"
            values={(f) => ({
              countedCashAmount: cents(f, 'counted'),
              note: String(f.get('note')),
            })}
          >
            <Field label="Counted cash">
              <Input
                name="counted"
                type="number"
                step="0.01"
                min="0"
                required
                value={count}
                onChange={(e) => setCount(e.target.value)}
              />
            </Field>
            <p className="text-xl">
              Over / short {money(Math.round(Number(count) * 100) - d.expected.expectedCashAmount)}
            </p>
            <Field label="Close note">
              <Input name="note" />
            </Field>
          </MoneyAction>
        </Section>
      ) : (
        <Section title="Closed drawer">
          <p>
            Counted {money(d.close.countedCashAmount)} · Over / short{' '}
            {money(d.close.overShortAmount)}
          </p>
          <p>
            {d.close.closedAt ? date(d.close.closedAt) : ''} · {d.close.closedBy?.name}
          </p>
          <p>{d.close.note}</p>
          <MoneyAction
            op="reopenDay"
            vars={{ dayCloseId: d.close.id }}
            label="Reopen day"
            approval={{ action: 'reopen_day', subjectId: d.close.id }}
            values={(f) => ({ reason: String(f.get('reason')) })}
          >
            <Reason />
          </MoneyAction>
        </Section>
      )}
    </div>
  )
}
