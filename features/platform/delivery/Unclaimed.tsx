'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Btn, Field, Input, Section, Status, inputClass, money } from '../lib/ui'
import { runOp, useAct } from './api'
import { Msg, Row, Sel } from './common'

const DISPOSITIONS: [string, string][] = [
  ['donated', 'Donated'],
  ['discarded', 'Discarded'],
  ['sold', 'Sold'],
]

function Dispose({ o }: { o: any }) {
  const { busy, error, info, act, setError } = useAct()
  const [open, setOpen] = useState(false)
  const [needsPin, setNeedsPin] = useState(false)
  const [pending, setPending] = useState(false)
  return (
    <div className="grid gap-2">
      <Btn onClick={() => setOpen(!open)}>{open ? 'Close' : 'Record disposal'}</Btn>
      {open && (
        <form
          className="grid gap-3 rounded-md border p-3"
          onSubmit={async (e) => {
            e.preventDefault()
            if (pending) return
            const f = new FormData(e.currentTarget)
            const disposition = String(f.get('disposition') || '')
            const note = String(f.get('note') || '')
            setPending(true)
            try {
              let approvalToken: string | undefined
              const pin = String(f.get('pin') || '')
              if (pin) {
                const a = await runOp('approveWithPin', {
                  pin,
                  action: 'dispose_unclaimed',
                  subjectId: o.orderId,
                  amount: o.totalAmount,
                  reason: `${disposition}${note ? `: ${note}` : ''}`,
                })
                if (!a.success) return setError(a.error || 'The PIN was not accepted.')
                approvalToken = a.data.approvalToken
              }
              const r = await act(
                'disposeUnclaimedOrder',
                { orderId: o.orderId, disposition, note, approvalToken },
                { done: 'Disposal recorded.' },
              )
              if (!r) setNeedsPin(true)
            } finally {
              setPending(false)
            }
          }}
        >
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor={'disp-' + o.orderId}>
              What was done
            </label>
            <Sel id={'disp-' + o.orderId} name="disposition" defaultValue="donated">
              {DISPOSITIONS.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </Sel>
          </div>
          <Field label="Note">
            <Input className={inputClass} name="note" />
          </Field>
          <Field label={needsPin ? 'Manager PIN (asked for above)' : 'Manager PIN (if you are not a manager)'}>
            <Input className={inputClass} name="pin" type="password" inputMode="numeric" autoComplete="off" />
          </Field>
          <Btn type="submit" disabled={busy || pending}>
            {busy || pending ? 'Saving…' : 'Confirm disposal'}
          </Btn>
        </form>
      )}
      <Msg error={error} info={info} />
    </div>
  )
}

function Notice1({ o }: { o: any }) {
  const { busy, error, info, act } = useAct()
  return (
    <div className="grid gap-1">
      <Btn
        disabled={busy || Boolean(o.noticeSentAt)}
        onClick={() =>
          act('sendUnclaimedNotice', { orderIds: [o.orderId] }, { done: 'Final notice sent.' })
        }
      >
        {o.noticeSentAt ? 'Notice sent' : busy ? 'Sending…' : 'Send final notice'}
      </Btn>
      <Msg error={error} info={info} />
    </div>
  )
}

export function Unclaimed({
  data,
  currency,
  minDays,
}: {
  data: any
  currency: string
  minDays: number
}) {
  const b = data.buckets
  return (
    <div className="grid gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Under 30 days', b.under30],
          ['30 to 59 days', b.d30to59],
          ['60 to 89 days', b.d60to89],
          ['90 days and over', b.d90plus],
        ].map(([t, n]) => (
          <Section key={t as string} title={t as string}>
            <p className="text-3xl font-semibold">{n as number}</p>
          </Section>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Waiting at least (days)
          <input
            name="minDays"
            type="number"
            min="0"
            defaultValue={minDays}
            className="h-11 w-32 rounded-md border bg-background px-3"
          />
        </label>
        <button className="h-11 rounded-md border px-4">Show</button>
      </form>
      <p className="text-sm">
        An order can be disposed of only after the final notice and {data.unclaimedAfterDays} days
        waiting.
      </p>
      <Section title={`Waiting to be collected (${data.orders.length})`}>
        {data.orders.length === 0 && <p className="text-sm">Nothing is waiting.</p>}
        <div className="grid gap-3">
          {data.orders.map((o: any) => (
            <div key={o.orderId} className="grid gap-2 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Link className="font-semibold underline" href={'/dashboard/platform/orders/' + o.orderId}>
                  Ticket {o.ticketNumber}
                </Link>
                <Status value={o.status} />
                <span>{o.daysReady} days since ready</span>
              </div>
              <p>
                <Link className="underline" href={'/dashboard/platform/customers/' + o.customerId}>
                  {o.customerName}
                </Link>{' '}
                · {o.phone} · {o.pieceCount} piece(s) · Rack {o.rackLabel || 'not set'}
              </p>
              <p>
                Total {money(o.totalAmount, currency)} · Owes {money(o.balanceAmount, currency)} ·{' '}
                {o.remindersSent} reminder(s) sent
                {o.noticeSentAt ? ' · final notice sent' : ''}
              </p>
              <Row>
                <Notice1 o={o} />
              </Row>
              {o.canDispose && <Dispose o={o} />}
              {!o.canDispose && (
                <p className="text-xs">
                  Disposal opens after the final notice and {data.unclaimedAfterDays} days.
                </p>
              )}
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}
