'use client'
import Link from 'next/link'
import { useState } from 'react'
import { ActionForm } from '../lib/ActionForm'
import { runOperation } from '../lib/request'
import { Btn, Field, Input, Section } from '../lib/ui'
import { ScanInput } from './ScanInput'
import { useScanQueue } from './useScanQueue'

export function RackScreen() {
  const [tickets, setTickets] = useState<any[]>([])
  const [rack, setRack] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const scanner = useScanQueue(async (code) => {
    const result = await runOperation('orderDetail', { ticketNumber: code })
    if (!result.success) {
      setErrors((previous) => [code + ' · ' + (result.error || 'Ticket not found.'), ...previous])
      return
    }
    const order = result.data.order
    setTickets((previous) =>
      previous.some((ticket) => ticket.id === order.id) ? previous : [...previous, order],
    )
  })
  const orderIds = tickets.map((ticket) => ticket.id)

  return (
    <Section title="Scan tickets, then the rack label">
      <ScanInput {...scanner} ariaLabel="Ticket number" />
      {errors.map((error, index) => (
        <p key={index} role="alert" className="rounded border border-destructive p-3 text-sm">
          {error}
        </p>
      ))}
      {tickets.map((ticket) => (
        <div className="flex items-center justify-between gap-2" key={ticket.id}>
          <Link href={'/dashboard/platform/orders/' + ticket.id}>
            Ticket {ticket.ticketNumber} · {ticket.pieceCount} pieces · Rack{' '}
            {ticket.rackLabel || 'not set'}
          </Link>
          <Btn onClick={() => setTickets(tickets.filter((other) => other.id !== ticket.id))}>
            Remove
          </Btn>
        </div>
      ))}
      <Field label="Rack label">
        <Input value={rack} onChange={(event) => setRack(event.target.value)} />
      </Field>
      {tickets.length > 0 && (
        <>
          <ActionForm op="setRack" vars={{ orderIds, rackLabel: rack }} label="Set rack" />
          <ActionForm
            op="markReady"
            vars={{ orderIds, rackLabel: rack }}
            label="Mark batch ready"
            toVars={(form) => ({
              confirmedPieceCount: Number(form.get('pieces')),
              bagsOut: Number(form.get('bags')),
              hangingCount: Number(form.get('hanging')),
            })}
          >
            <Field label="Piece count">
              <Input name="pieces" type="number" min="0" required />
            </Field>
            <Field label="Bag count">
              <Input name="bags" type="number" min="0" defaultValue="0" required />
            </Field>
            <Field label="Hanging pieces">
              <Input name="hanging" type="number" min="0" defaultValue="0" />
            </Field>
          </ActionForm>
        </>
      )}
    </Section>
  )
}
