'use client'
import { useRef, useState } from 'react'
import { Btn, Field, Input, Section, Status, inputClass, label, money } from '../lib/ui'
import { newKey, uploadStopPhoto, useAct } from './api'
import { Msg, Row, Sel, StopSummary, addressText, dayLabel, toCents } from './common'

const FAIL: [string, string][] = [
  ['not_home', 'Nobody home'],
  ['nothing_out', 'Nothing left out'],
  ['no_access', 'Could not get in'],
  ['refused', 'Customer refused'],
  ['other', 'Other'],
]

const mapsUrl = (s: any) =>
  'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(addressText(s))

function Contact({ stop }: { stop: any }) {
  if (!stop.contactPhone) return null
  const tel = stop.contactPhone.replace(/[^0-9+]/g, '')
  const link = 'inline-flex min-h-11 items-center rounded-md border px-4 text-sm underline'
  return (
    <Row>
      {stop.source !== 'locker' && (
        <a className={link} href={mapsUrl(stop)} target="_blank" rel="noreferrer">
          Navigate
        </a>
      )}
      <a className={link} href={'tel:' + tel}>
        Call
      </a>
      <a className={link} href={'sms:' + tel}>
        Text
      </a>
    </Row>
  )
}

function Fail({ stop }: { stop: any }) {
  const { busy, error, act } = useAct()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('not_home')
  return (
    <div className="grid gap-2">
      <Btn onClick={() => setOpen(!open)}>{open ? 'Close' : 'Could not do this stop'}</Btn>
      {open && (
        <form
          className="grid gap-3 rounded-md border p-3"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            act('failStop', { stopId: stop.stopId, reason, note: String(f.get('note') || '') })
          }}
        >
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor={'fail-' + stop.stopId}>
              What happened
            </label>
            <Sel id={'fail-' + stop.stopId} value={reason} onChange={(e) => setReason(e.target.value)}>
              {FAIL.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </Sel>
          </div>
          <Field label={reason === 'other' ? 'Say what happened' : 'Note (optional)'}>
            <Input className={inputClass} name="note" required={reason === 'other'} />
          </Field>
          <Btn type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Mark stop failed'}
          </Btn>
        </form>
      )}
      <Msg error={error} />
    </div>
  )
}

function Complete({ stop, tenders, currency }: { stop: any; tenders: string[]; currency: string }) {
  const { busy, error, act, setError } = useAct()
  const completeKey = useRef(newKey())
  const payKey = useRef(newKey())
  const photoDone = useRef(false)
  const pickup = stop.kind === 'pickup'
  const balance: number = stop.order?.balanceAmount || 0
  const [how, setHow] = useState('none')
  const [uploading, setUploading] = useState(false)
  const inFlight = useRef(false)
  const submit = async (f: FormData, chargeCard: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    try {
    const file = f.get('photo')
    if (file instanceof File && file.size > 0 && !photoDone.current) {
      setUploading(true)
      const up = await uploadStopPhoto(stop.orderId, stop.stopId, pickup ? 'pickup_proof' : 'delivery_proof', file)
      setUploading(false)
      if (!up.success) return setError(up.error || 'The photo did not upload.')
      photoDone.current = true
    }
    const input: Record<string, unknown> = {
      stopId: stop.stopId,
      note: String(f.get('note') || ''),
      idempotencyKey: completeKey.current,
    }
    if (pickup) {
      input.bagCount = Number(f.get('bags') || 0)
    } else {
      input.leftAt = String(f.get('leftAt') || 'handed')
      if (stop.source === 'locker') {
        input.lockerNumber = String(f.get('lockerNumber') || '')
        input.lockerCode = String(f.get('lockerCode') || '')
      }
      if (chargeCard) input.chargeCard = true
      else if (how !== 'none' && balance > 0) {
        const amount = toCents(String(f.get('amount') || ''))
        input.payment = {
          tender: how,
          amount: amount || undefined,
          tenderedAmount: how === 'cash' ? toCents(String(f.get('tendered') || '')) || undefined : undefined,
          reference: String(f.get('reference') || '') || undefined,
          idempotencyKey: payKey.current,
        }
      }
    }
    await act('completeStop', { input })
    } finally {
      inFlight.current = false
    }
  }
  const busyNow = busy || uploading
  return (
    <form
      className="grid gap-3 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        void submit(f, ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'card')
      }}
    >
      <p className="font-medium">{pickup ? 'Collect' : 'Deliver'}</p>
      {pickup ? (
        <Field label="Bags collected">
          <Input className={inputClass} name="bags" type="number" inputMode="numeric" min="1" max="200" defaultValue={stop.bagCount || 1} required />
        </Field>
      ) : (
        <>
          {stop.source === 'locker' ? (
            <>
              <Field label="Locker number">
                <Input className={inputClass} name="lockerNumber" defaultValue={stop.lockerNumber || ''} required />
              </Field>
              <Field label="Locker code">
                <Input className={inputClass} name="lockerCode" />
              </Field>
            </>
          ) : (
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor={'left-' + stop.stopId}>
                Where it was left
              </label>
              <Sel id={'left-' + stop.stopId} name="leftAt" defaultValue="handed">
                <option value="handed">Handed to the customer</option>
                <option value="door">Left at the door</option>
                <option value="concierge">Left with the concierge</option>
              </Sel>
            </div>
          )}
          {balance > 0 && !stop.order?.businessAccountId && (
            <div className="grid gap-3 rounded-md border p-3">
              <p className="text-sm">Owed: {money(balance, currency)}</p>
              <div className="grid gap-2">
                <label className="text-sm font-medium" htmlFor={'pay-' + stop.stopId}>
                  Payment at the door
                </label>
                <Sel id={'pay-' + stop.stopId} value={how} onChange={(e) => setHow(e.target.value)}>
                  <option value="none">Not taken now (send the pay link)</option>
                  {tenders.map((t) => (
                    <option key={t} value={t}>
                      {label(t)}
                    </option>
                  ))}
                </Sel>
              </div>
              {how !== 'none' && (
                <>
                  <Field label="Amount">
                    <Input className={inputClass} name="amount" inputMode="decimal" defaultValue={(balance / 100).toFixed(2)} />
                  </Field>
                  {how === 'cash' && (
                    <Field label="Cash handed over">
                      <Input className={inputClass} name="tendered" inputMode="decimal" />
                    </Field>
                  )}
                  {how === 'check' && (
                    <Field label="Check number">
                      <Input className={inputClass} name="reference" />
                    </Field>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
      <Field label={pickup ? 'Photo of the bags' : 'Photo of the delivery'}>
        <Input className={inputClass} name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" />
      </Field>
      <Field label="Note">
        <Input className={inputClass} name="note" />
      </Field>
      <Btn type="submit" disabled={busyNow}>
        {busyNow ? 'Saving…' : pickup ? 'Bags collected' : how !== 'none' ? 'Take payment and deliver' : 'Delivered'}
      </Btn>
      {!pickup && balance > 0 && !stop.order?.businessAccountId && (
        <Btn type="submit" value="card" disabled={busyNow}>
          Charge the card on file and deliver
        </Btn>
      )}
      <Msg error={error} />
    </form>
  )
}

function DriverStop({ stop, next, tenders, currency }: { stop: any; next: boolean; tenders: string[]; currency: string }) {
  const { busy, error, act } = useAct()
  const open = ['scheduled', 'assigned', 'en_route', 'arrived'].includes(stop.status)
  return (
    <div className={'grid gap-3 rounded-lg border p-3 ' + (next ? 'border-primary' : '')}>
      {next && <p className="text-xs font-semibold uppercase">Next stop</p>}
      <StopSummary stop={stop} />
      {stop.order?.customerNote && <p className="text-sm">Customer note: {stop.order.customerNote}</p>}
      {stop.order?.balanceAmount > 0 && stop.kind === 'delivery' && (
        <p className="text-sm font-medium">Owed {money(stop.order.balanceAmount, currency)}</p>
      )}
      <Contact stop={stop} />
      {open && (
        <>
          {['scheduled', 'assigned'].includes(stop.status) && (
            <Btn disabled={busy} onClick={() => act('startStop', { stopId: stop.stopId }, { done: 'On the way. The customer was told.' })}>
              {busy ? 'Working…' : 'Start this stop'}
            </Btn>
          )}
          <Complete stop={stop} tenders={tenders} currency={currency} />
          <Fail stop={stop} />
        </>
      )}
      <Msg error={error} />
    </div>
  )
}

export function DriverRun({ run }: { run: any }) {
  const { busy, error, info, act } = useAct()
  const tenders: string[] = run.acceptedTenders || []
  return (
    <div className="grid gap-5">
      <p className="text-sm">{dayLabel(run.date)}</p>
      {run.runs.map((r: any) => (
        <Section key={r.runId} title={r.route?.name || 'Route'}>
          <Row>
            <Status value={r.status} />
            {r.status !== 'finished' && (
              <Btn primary disabled={busy} onClick={() => act('startRun', { runId: r.runId }, { done: 'Run started.' })}>
                {busy ? 'Starting…' : r.status === 'started' ? 'Load new stops' : 'Start run'}
              </Btn>
            )}
          </Row>
        </Section>
      ))}
      <Msg error={error} info={info} />
      {run.stops.length === 0 && <p className="text-sm">No stops for you on this day.</p>}
      <div className="grid gap-4">
        {run.stops.map((s: any) => (
          <DriverStop key={s.stopId} stop={s} next={s.stopId === run.next} tenders={tenders} currency={run.currencyCode} />
        ))}
      </div>
      <Unload orders={run.toUnload} />
    </div>
  )
}

function Unload({ orders }: { orders: any[] }) {
  const { busy, error, info, act } = useAct()
  if (!orders.length) return null
  return (
    <Section title={`On the van (${orders.length})`}>
      {orders.map((o) => (
        <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>
            Ticket {o.ticketNumber} · {o.customer.firstName} {o.customer.lastName} · {o.bagsIn} bag(s)
          </span>
          <Btn disabled={busy} onClick={() => act('receiveAtLocation', { orderIds: [o.id] }, { done: `Ticket ${o.ticketNumber} unloaded at the store.` })}>
            {busy ? 'Working…' : 'Unload at store'}
          </Btn>
        </div>
      ))}
      <Msg error={error} info={info} />
    </Section>
  )
}
