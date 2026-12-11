'use client'
import { useState } from 'react'
import { ActionForm } from '../lib/ActionForm'
import { label } from '../lib/format'
import { Choice, Field, Input, Section, Status } from '../lib/ui'

const counts = (
  <>
    <Field label="Piece count">
      <Input name="pieces" type="number" min="0" required />
    </Field>
    <Field label="Bag count">
      <Input name="bags" type="number" min="0" defaultValue="0" required />
    </Field>
  </>
)

export function TransfersScreen({ data }: { data: any }) {
  const [selected, setSelected] = useState<string[]>([])
  const [received, setReceived] = useState<any>(null)
  const waiting = [...data.waitingForPlant, ...data.waitingForStore]

  return (
    <div className="grid min-w-0 gap-4">
      <Section title="Build a batch">
        <p>Sending from {data.locationName}</p>
        {!waiting.length && <p>No orders waiting for transfer.</p>}
        {waiting.map((order: any) => (
          <label className="flex gap-3" key={order.orderId}>
            <Input
              type="checkbox"
              checked={selected.includes(order.orderId)}
              onChange={(event) =>
                setSelected(
                  event.target.checked
                    ? [...selected, order.orderId]
                    : selected.filter((id) => id !== order.orderId),
                )
              }
            />
            <span>
              Ticket {order.ticketNumber} · {order.customerName} · {order.pieceCount} pieces · To{' '}
              {order.toLocation?.name}
            </span>
          </label>
        ))}
        {selected.length > 0 && (
          <ActionForm
            op="createTransfer"
            vars={{ orderIds: selected, fromLocationId: data.locationId }}
            label="Create transfer"
            toVars={(form) => ({ toLocationId: String(form.get('destination')) })}
            after={() => setSelected([])}
          >
            <Field label="Destination">
              <Choice name="destination" required>
                {data.destinations.map((location: any) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </Choice>
            </Field>
          </ActionForm>
        )}
      </Section>
      <Section title="Transfers">
        {!data.batches.length && <p>No open transfers.</p>}
        {data.batches.map((batch: any) => (
          <Section key={batch.id} title={'Batch ' + batch.number}>
            <Status value={batch.status} />
            <p>
              {batch.fromLocation.name} → {batch.toLocation.name}
            </p>
            <p>
              {batch.pieceCountOut} pieces · {batch.bagCountOut} bags out
            </p>
            {batch.orders?.map((order: any) => (
              <p key={order.id}>
                Ticket {order.ticketNumber} · {order.pieceCount} pieces
              </p>
            ))}
            {batch.status === 'open' && !batch.incoming && (
              <>
                <ActionForm
                  op="departTransfer"
                  vars={{ transferId: batch.id }}
                  label="Count out and depart"
                  toVars={(form) => ({
                    pieceCount: Number(form.get('pieces')),
                    bagCount: Number(form.get('bags')),
                  })}
                >
                  {counts}
                </ActionForm>
                {batch.orders?.length > 1 &&
                  batch.orders.map((order: any) => (
                    <ActionForm
                      key={order.id}
                      op="cancelTransfer"
                      vars={{ transferId: batch.id, orderIds: [order.id] }}
                      label={'Take ticket ' + order.ticketNumber + ' out of the batch'}
                    />
                  ))}
                <ActionForm
                  op="cancelTransfer"
                  vars={{ transferId: batch.id }}
                  label="Cancel whole batch"
                />
              </>
            )}
            {batch.status === 'in_transit' && batch.incoming && (
              <ActionForm
                op="receiveTransfer"
                vars={{ transferId: batch.id }}
                label="Receive batch"
                toVars={(form) => ({
                  pieceCount: Number(form.get('pieces')),
                  bagCount: Number(form.get('bags')),
                  note: String(form.get('note')),
                  orders: (batch.orders || [])
                    .filter((order: any) => String(form.get('count-' + order.id) || '') !== '')
                    .map((order: any) => ({
                      orderId: order.id,
                      pieceCount: Number(form.get('count-' + order.id)),
                    })),
                })}
                after={setReceived}
              >
                {counts}
                {batch.orders?.map((order: any) => (
                  <Field key={order.id} label={'Ticket ' + order.ticketNumber + ' pieces counted'}>
                    <Input name={'count-' + order.id} type="number" min="0" />
                  </Field>
                ))}
                <Field label="Discrepancy note (required if counts differ)">
                  <Input name="note" />
                </Field>
              </ActionForm>
            )}
          </Section>
        ))}
        {received?.discrepancies && (
          <div role="status">
            <b>Received</b>
            {!received.discrepancies.length && <p>Counts matched.</p>}
            {received.discrepancies.map((line: any, index: number) => (
              <p key={index}>
                {line.ticketNumber ? 'Ticket ' + line.ticketNumber + ' ' : ''}
                {line.what}: expected {line.expected}, counted {line.counted}
              </p>
            ))}
          </div>
        )}
        {data.recent.map((batch: any) => (
          <p key={batch.id}>
            Batch {batch.number} · {label(batch.status)} · {batch.pieceCountIn} pieces received
          </p>
        ))}
      </Section>
    </div>
  )
}
