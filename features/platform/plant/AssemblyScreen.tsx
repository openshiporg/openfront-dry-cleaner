'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ActionForm } from '../lib/ActionForm'
import { label } from '../lib/format'
import { runOperation } from '../lib/request'
import { Btn, Section } from '../lib/ui'
import { ScanInput } from './ScanInput'
import { useScanQueue } from './useScanQueue'

export function AssemblyScreen({ data, locationId }: { data: any; locationId?: string }) {
  const router = useRouter()
  const [last, setLast] = useState<any>(null)
  const [errors, setErrors] = useState<{ code: string; error: string }[]>([])
  const scanner = useScanQueue(async (code) => {
    const result = await runOperation('assembleGarment', { locationId, code })
    if (!result.success) {
      setErrors((previous) => [{ code, error: result.error || 'Scan refused.' }, ...previous])
      // The big slot number must never belong to an earlier piece than the one in hand.
      setLast({ failedCode: code })
      return
    }
    setLast(result.data && { ...result.data, scannedCode: code })
    router.refresh()
  })

  return (
    <div className="grid min-w-0 gap-4">
      <Section title="Scan a piece">
        <ScanInput {...scanner} ariaLabel="Piece code" />
        {errors.map((entry, index) => (
          <p key={index} role="alert" className="rounded border border-destructive p-3 text-sm">
            {entry.code} · {entry.error}
          </p>
        ))}
        {errors.length > 0 && <Btn onClick={() => { setErrors([]); setLast((shown: any) => (shown?.failedCode ? null : shown)) }}>Clear errors</Btn>}
        {last?.failedCode && (
          <div role="status" className="rounded-xl border-2 border-destructive p-6">
            <p className="text-2xl font-bold">No slot confirmed for {last.failedCode}</p>
          </div>
        )}
        {last && !last.failedCode && (
          <div role="status" className="rounded-xl bg-primary p-6 text-primary-foreground">
            <p>Slot for {last.scannedCode}</p>
            <p className="text-7xl font-bold">{last.slotLabel ?? 'No slot'}</p>
            <p className="text-2xl">
              {last.assembledCount} of {last.pieceCount}
            </p>
            {last.orderComplete && <b>Order complete: bag and rack</b>}
            {last.ready && <p>Order marked ready.</p>}
            {last.readyError && <p>{last.readyError}</p>}
            {last.warning && <p>{last.warning}</p>}
            {last.waiting?.length > 0 && (
              <p>Still to come: {last.waiting.map((piece: any) => piece.code).join(', ')}</p>
            )}
          </div>
        )}
      </Section>
      <Section title={'Slots in use · ' + data.inUse + ' / ' + data.slotCount}>
        <p>{data.waitingAtInspection} pieces waiting at inspection</p>
        {!data.slots.length && <p>No slots in use.</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          {data.slots.map((slot: any) => (
            <div className="grid gap-3 rounded border p-4" key={slot.slotId}>
              <b className="text-3xl">{slot.label}</b>
              <Link href={'/dashboard/platform/orders/' + slot.orderId}>
                Ticket {slot.ticketNumber} · {slot.customerName}
              </Link>
              <p>
                {slot.assembledCount} of {slot.orderPieceCount}
              </p>
              {slot.waiting.map((piece: any) => (
                <p key={piece.code}>
                  {piece.code} · {label(piece.stage)}
                </p>
              ))}
              <ActionForm
                op="emptyAssemblySlot"
                vars={{ slotId: slot.slotId }}
                label="Empty slot"
              />
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}
