'use client'
import { useEffect, useState } from 'react'
import { Btn, Field, Input, Section, Status, inputClass, label } from '../lib/ui'
import { CustomerPicker } from '../customers/CustomerPicker'
import { runOp, useAct } from './api'
import { Msg, Row, SERVICES, Sel, SlotPicker, addressText, dayLabel } from './common'

const FREQUENCIES: [string, string][] = [
  ['weekly', 'Every week'],
  ['biweekly', 'Every two weeks'],
  ['every_4_weeks', 'Every four weeks'],
]

function RecurringRow({ r }: { r: any }) {
  const { busy, error, act } = useAct()
  const set = (status: string, done: string) =>
    act('saveRecurringPickup', { input: { customerId: r.customer.id, status } }, { done })
  return (
    <div className="grid gap-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <b>
          {r.customer.firstName} {r.customer.lastName}
        </b>
        <Status value={r.status} />
        <span>{label(r.frequency)}</span>
        <span>next {dayLabel(r.nextDate)}</span>
      </div>
      <p>
        {r.route?.name} · pickup {r.slot?.startTime} to {r.slot?.endTime}
        {r.autoDeliverySlot ? ` · delivery ${r.autoDeliverySlot.startTime} to ${r.autoDeliverySlot.endTime}` : ''}
      </p>
      <p>{r.address ? addressText(r.address) : ''}</p>
      <p>
        {r.bagCount} bag(s){r.note ? ` · ${r.note}` : ''}
        {r.skipDates?.length ? ` · skips ${r.skipDates.join(', ')}` : ''}
      </p>
      <Row>
        {r.status === 'active' && (
          <Btn disabled={busy} onClick={() => set('paused', 'Paused.')}>
            Pause
          </Btn>
        )}
        {r.status === 'paused' && (
          <Btn disabled={busy} onClick={() => set('active', 'Resumed.')}>
            Resume
          </Btn>
        )}
        <Btn disabled={busy} onClick={() => set('ended', 'Ended.')}>
          End schedule
        </Btn>
      </Row>
      <Msg error={error} />
    </div>
  )
}

function NewSchedule() {
  const { busy, error, info, act } = useAct()
  const [customer, setCustomer] = useState<any>(null)
  const [addresses, setAddresses] = useState<any[]>([])
  const [addressId, setAddressId] = useState('')
  const [pickup, setPickup] = useState<{ slotId: string; date: string } | null>(null)
  const [back, setBack] = useState<{ slotId: string; date: string } | null>(null)
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    let live = true
    setAddresses([])
    setAddressId('')
    setLoadError('')
    if (!customer) return
    runOp('customerDetail', { id: customer.id }).then((r) => {
      if (!live) return
      if (!r.success) return setLoadError(r.error || 'Could not read the customer.')
      const list = r.data.addresses || []
      setAddresses(list)
      setAddressId(list.find((a: any) => a.isDefault)?.id || list[0]?.id || '')
    })
    return () => {
      live = false
    }
  }, [customer])
  const address = addresses.find((a) => a.id === addressId)
  return (
    <Section title="New repeat pickup">
      <CustomerPicker selected={customer} onSelect={setCustomer} allowAdd={false} />
      {customer && (
        <form
          className="grid gap-4 sm:max-w-xl"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            act(
              'saveRecurringPickup',
              {
                input: {
                  customerId: customer.id,
                  addressId,
                  slotId: pickup?.slotId,
                  frequency: String(f.get('frequency') || 'weekly'),
                  startDate: String(f.get('startDate') || '') || undefined,
                  autoDeliverySlotId: back?.slotId,
                  servicesRequested: SERVICES.map(([v]) => v).filter((v) => f.get('svc-' + v) === 'on'),
                  bagCount: Number(f.get('bags') || 1),
                  note: String(f.get('note') || ''),
                  status: 'active',
                },
              },
              { done: 'Repeat pickup saved.' },
            )
          }}
        >
          {loadError && <p role="alert">{loadError}</p>}
          {customer && addresses.length === 0 && !loadError && (
            <p className="text-sm">This customer has no saved address. Book a pickup for them first, which saves one.</p>
          )}
          {addresses.length > 0 && (
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="rec-address">
                Collect from
              </label>
              <Sel id="rec-address" value={addressId} onChange={(e) => setAddressId(e.target.value)}>
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {[a.label, a.address1, a.city, a.postalCode].filter(Boolean).join(', ')}
                  </option>
                ))}
              </Sel>
            </div>
          )}
          <SlotPicker postalCode={address?.postalCode} kind="pickup" onChange={setPickup} name="Pickup window (day of week)" />
          <SlotPicker postalCode={address?.postalCode} kind="delivery" onChange={setBack} name="Return delivery window (optional)" />
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="rec-frequency">
              How often
            </label>
            <Sel id="rec-frequency" name="frequency" defaultValue="weekly">
              {FREQUENCIES.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </Sel>
          </div>
          <Field label="Start no earlier than">
            <Input className={inputClass} name="startDate" type="date" />
          </Field>
          <Field label="Bags">
            <Input className={inputClass} name="bags" type="number" min="1" max="50" defaultValue="1" />
          </Field>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-2 font-medium">Services</legend>
            {SERVICES.map(([v, t]) => (
              <label key={v} className="flex min-h-11 items-center gap-2">
                <input type="checkbox" className="h-5 w-5" name={'svc-' + v} /> {t}
              </label>
            ))}
          </fieldset>
          <Field label="Note">
            <Input className={inputClass} name="note" />
          </Field>
          <Btn type="submit" disabled={busy || !pickup || !addressId}>
            {busy ? 'Saving…' : 'Save repeat pickup'}
          </Btn>
          <Msg error={error} info={info} />
        </form>
      )}
    </Section>
  )
}

export function Recurring({ rows }: { rows: any[] }) {
  return (
    <div className="grid gap-6">
      <Section title={`Repeat pickups (${rows.length})`}>
        {rows.length === 0 && <p className="text-sm">No repeat pickups yet.</p>}
        <div className="grid gap-3">
          {rows.map((r) => (
            <RecurringRow key={r.recurringId} r={r} />
          ))}
        </div>
      </Section>
      <NewSchedule />
    </div>
  )
}
