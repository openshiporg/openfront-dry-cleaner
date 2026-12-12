'use client'
import { useEffect, useState } from 'react'
import { Btn, Section } from '../lib/ui'
import { runOp, useAct } from './api'
import { Msg, Sel, SlotPicker } from './common'

/**
 * "Book delivery" on the order page. The order page shows it only when the order is ready and
 * has no open delivery stop. The command enforces the minimum hours; its message is shown as is.
 */
export function BookDelivery({ orderId, customerId }: { orderId: string; customerId: string }) {
  const { busy, error, info, act } = useAct()
  const [open, setOpen] = useState(false)
  const [slot, setSlot] = useState<{ slotId: string; date: string } | null>(null)
  const [addresses, setAddresses] = useState<any[] | null>(null)
  const [addressId, setAddressId] = useState('')
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    if (!open || addresses) return
    runOp('customerDetail', { id: customerId }).then((r) => {
      if (!r.success) return setLoadError(r.error || 'Could not read the customer.')
      const list = r.data.addresses || []
      setAddresses(list)
      setAddressId(list.find((a: any) => a.isDefault)?.id || list[0]?.id || '')
    })
  }, [open, addresses, customerId])
  const address = addresses?.find((a) => a.id === addressId)
  return (
    <Section title="Return delivery">
      <p className="text-sm">This order is ready and has no return delivery booked.</p>
      <div>
        <Btn onClick={() => setOpen(!open)}>{open ? 'Close' : 'Book delivery'}</Btn>
      </div>
      {open && (
        <div className="grid gap-3 rounded-md border p-3">
          {loadError && <p role="alert">{loadError}</p>}
          {addresses && addresses.length === 0 && (
            <p className="text-sm">This customer has no saved address. Add one on the customer page first.</p>
          )}
          {addresses && addresses.length > 0 && (
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="book-address">
                Deliver to
              </label>
              <Sel id="book-address" value={addressId} onChange={(e) => setAddressId(e.target.value)}>
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {[a.label, a.address1, a.city, a.postalCode].filter(Boolean).join(', ')}
                  </option>
                ))}
              </Sel>
            </div>
          )}
          <SlotPicker postalCode={address?.postalCode} kind="delivery" orderId={orderId} onChange={setSlot} name="Delivery window" />
          <Btn
            primary
            disabled={busy || !slot || !addressId}
            onClick={() =>
              act(
                'scheduleDelivery',
                { orderId, slotId: slot!.slotId, date: slot!.date, addressId },
                { done: 'Delivery booked.', after: () => setOpen(false) },
              )
            }
          >
            {busy ? 'Booking…' : 'Confirm delivery'}
          </Btn>
        </div>
      )}
      <Msg error={error} info={info} />
    </Section>
  )
}
