'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Btn, Field, Input, Section, inputClass } from '../lib/ui'
import { CustomerPicker } from '../customers/CustomerPicker'
import { newKey, runOp, useAct } from './api'
import { Msg, SERVICES, Sel, SlotPicker } from './common'

/** Customer's addresses (customerDetail) and the choice between a saved one and a new one. */
function useAddresses(customerId: string | undefined) {
  const [addresses, setAddresses] = useState<any[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setAddresses([])
    setError('')
    if (!customerId) return
    runOp('customerDetail', { id: customerId }).then((r) => {
      if (!live) return
      if (r.success) setAddresses(r.data.addresses || [])
      else setError(r.error || 'Could not read the customer.')
    })
    return () => {
      live = false
    }
  }, [customerId])
  return { addresses, error }
}

function AddressFields({ onPostal }: { onPostal: (v: string) => void }) {
  const prefix = ''
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Address">
        <Input className={inputClass} name={prefix + 'address1'} required />
      </Field>
      <Field label="Apartment or suite">
        <Input className={inputClass} name={prefix + 'address2'} />
      </Field>
      <Field label="City">
        <Input className={inputClass} name={prefix + 'city'} required />
      </Field>
      <Field label="State or region">
        <Input className={inputClass} name={prefix + 'region'} />
      </Field>
      <Field label="Postal code">
        <Input className={inputClass} name={prefix + 'postalCode'} required onChange={(e) => onPostal(e.target.value.trim())} />
      </Field>
    </div>
  )
}

export function NewPickup() {
  const { busy, error, act } = useAct()
  const [customer, setCustomer] = useState<any>(null)
  const { addresses, error: addressError } = useAddresses(customer?.id)
  const [addressId, setAddressId] = useState('')
  const [postal, setPostal] = useState('')
  const [slot, setSlot] = useState<{ slotId: string; date: string } | null>(null)
  const [back, setBack] = useState<{ slotId: string; date: string } | null>(null)
  const [withReturn, setWithReturn] = useState(false)
  const [result, setResult] = useState<any>(null)
  const key = useRef(newKey())
  const useNew = !addresses.length || addressId === 'new'
  const chosen = addresses.find((a) => a.id === addressId)
  useEffect(() => {
    if (addresses.length) setAddressId((id) => id || addresses.find((a) => a.isDefault)?.id || addresses[0].id)
  }, [addresses])
  const code = useNew ? postal : chosen?.postalCode || ''
  return (
    <Section title="Book a pickup for a customer">
      <CustomerPicker
        selected={customer}
        onSelect={(c) => {
          setCustomer(c)
          setAddressId('')
          setPostal('')
          key.current = newKey()
        }}
      />
      {customer && (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const services = SERVICES.map(([v]) => v).filter((v) => f.get('svc-' + v) === 'on')
            const input: Record<string, unknown> = {
              customerId: customer.id,
              slotId: slot?.slotId,
              date: slot?.date,
              servicesRequested: services,
              bagCount: Number(f.get('bags') || 1),
              isExpress: f.get('express') === 'on',
              customerNote: String(f.get('customerNote') || ''),
              instructions: String(f.get('instructions') || ''),
              idempotencyKey: key.current,
            }
            if (withReturn && back) {
              input.deliverySlotId = back.slotId
              input.deliveryDate = back.date
            }
            if (useNew)
              input.address = {
                address1: String(f.get('address1') || ''),
                address2: String(f.get('address2') || ''),
                city: String(f.get('city') || ''),
                region: String(f.get('region') || ''),
                postalCode: String(f.get('postalCode') || ''),
                isDefault: !addresses.length,
              }
            else input.addressId = addressId
            act('createPickupForCustomer', { input }, {
              refresh: true,
              after: (d) => {
                key.current = newKey()
                setSlot(null)
                setBack(null)
                setResult(d)
              },
            })
          }}
        >
          {addressError && <p role="alert">{addressError}</p>}
          {addresses.length > 0 && (
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="pickup-address">
                Collect from
              </label>
              <Sel id="pickup-address" value={addressId} onChange={(e) => setAddressId(e.target.value)}>
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {[a.label, a.address1, a.city, a.postalCode].filter(Boolean).join(', ')}
                  </option>
                ))}
                <option value="new">A new address</option>
              </Sel>
            </div>
          )}
          {useNew && (
            <div className="grid gap-3">
              <AddressFields onPostal={setPostal} />
            </div>
          )}
          <SlotPicker postalCode={code} kind="pickup" onChange={setSlot} name="Pickup window" />
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={withReturn}
              onChange={(e) => setWithReturn(e.target.checked)}
            />
            Book the return delivery now
          </label>
          {withReturn && (
            <SlotPicker
              postalCode={code}
              kind="delivery"
              onChange={setBack}
              name="Delivery window"
            />
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bags">
              <Input className={inputClass} name="bags" type="number" min="1" max="50" defaultValue="1" required />
            </Field>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="h-5 w-5" name="express" /> Express
            </label>
          </div>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-2 font-medium">Services</legend>
            {SERVICES.map(([v, t]) => (
              <label key={v} className="flex min-h-11 items-center gap-2">
                <input type="checkbox" className="h-5 w-5" name={'svc-' + v} /> {t}
              </label>
            ))}
          </fieldset>
          <Field label="Customer note">
            <Input className={inputClass} name="customerNote" />
          </Field>
          <Field label="Instructions for the driver">
            <Input className={inputClass} name="instructions" />
          </Field>
          <Btn type="submit" disabled={busy || !slot || (withReturn && !back)}>
            {busy ? 'Booking…' : 'Book pickup'}
          </Btn>
          <Msg error={error} />
          {result && (
            <div role="status" className="rounded-lg border bg-muted/40 p-4 text-sm">
              Pickup booked as ticket {result.ticketNumber}.{' '}
              <Link className="underline" href={'/dashboard/platform/orders/' + result.orderId}>
                Open the order
              </Link>
            </div>
          )}
        </form>
      )}
    </Section>
  )
}
