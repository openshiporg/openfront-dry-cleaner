'use client'
import { useState } from 'react'
import { Btn, Field, Input, Section, Status, inputClass } from '../lib/ui'
import { useAct } from './api'
import { Msg, Row, Sel, SlotPicker, StopSummary, dayLabel } from './common'

/** Actions on one stop on the board: cancel, reschedule. */
function StopActions({ stop }: { stop: any }) {
  const { busy, error, info, act } = useAct()
  const [mode, setMode] = useState<'' | 'cancel' | 'reschedule'>('')
  const [slot, setSlot] = useState<{ slotId: string; date: string } | null>(null)
  const canMove = ['scheduled', 'assigned', 'failed'].includes(stop.status) && stop.source !== 'locker' && stop.routeId
  const canCancel = ['scheduled', 'assigned'].includes(stop.status)
  if (!canMove && !canCancel) return null
  return (
    <div className="grid gap-2">
      <Row>
        {canMove && (
          <Btn onClick={() => setMode(mode === 'reschedule' ? '' : 'reschedule')}>
            {stop.status === 'failed' ? 'Rebook' : 'Reschedule'}
          </Btn>
        )}
        {canCancel && <Btn onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>Cancel stop</Btn>}
      </Row>
      {mode === 'reschedule' && (
        <div className="grid gap-3 rounded-md border p-3">
          <SlotPicker
            routeId={stop.routeId}
            kind={stop.kind}
            orderId={stop.kind === 'delivery' ? stop.orderId : undefined}
            onChange={setSlot}
            name="New window"
          />
          <Btn
            primary
            disabled={busy || !slot}
            onClick={() =>
              act(
                'rescheduleStop',
                { stopId: stop.stopId, slotId: slot!.slotId, date: slot!.date },
                { done: 'Stop moved.', after: () => setMode('') },
              )
            }
          >
            {busy ? 'Saving…' : 'Move stop'}
          </Btn>
        </div>
      )}
      {mode === 'cancel' && (
        <form
          className="grid gap-3 rounded-md border p-3"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            act(
              'cancelStop',
              { stopId: stop.stopId, reason: String(f.get('reason') || '') },
              { done: 'Stop cancelled.', after: () => setMode('') },
            )
          }}
        >
          <Field label="Reason">
            <Input className={inputClass} name="reason" required />
          </Field>
          <Btn type="submit" disabled={busy}>
            {busy ? 'Cancelling…' : 'Confirm cancel'}
          </Btn>
        </form>
      )}
      <Msg error={error} info={info} />
    </div>
  )
}

function StopCard({ stop, children }: { stop: any; children?: React.ReactNode }) {
  return (
    <div className="grid gap-2 rounded-md border p-3">
      <StopSummary stop={stop} />
      {children}
      <StopActions stop={stop} />
    </div>
  )
}

function RunBlock({ run, board }: { run: any; board: any }) {
  const { busy, error, info, act } = useAct()
  const ids: string[] = run.stops.map((s: any) => s.stopId)
  const move = (index: number, by: number) => {
    const next = [...ids]
    const [item] = next.splice(index, 1)
    next.splice(index + by, 0, item)
    return act('reorderRun', { runId: run.runId, stopIds: next })
  }
  return (
    <Section title={`${run.route?.name || 'Route'} · ${run.driver?.name || 'No driver'}`}>
      <Row>
        <Status value={run.status} />
        <span className="text-sm">
          {run.counts.completed} done · {run.counts.failed} failed · {run.counts.open} open
        </span>
        {run.status !== 'finished' && run.counts.open > 0 && (
          <Btn
            disabled={busy}
            onClick={() => act('startRun', { runId: run.runId }, { done: 'Run started.' })}
          >
            {busy ? 'Working…' : run.status === 'started' ? 'Start new stops' : 'Start run'}
          </Btn>
        )}
      </Row>
      <Msg error={error} info={info} />
      <div className="grid gap-3">
        {run.stops.map((s: any, i: number) => (
          <StopCard key={s.stopId} stop={s}>
            <Row>
              {s.status === 'assigned' && (
                <>
                  <Btn disabled={busy || i === 0} aria-label="Move up" onClick={() => move(i, -1)}>
                    Up
                  </Btn>
                  <Btn
                    disabled={busy || i === run.stops.length - 1}
                    aria-label="Move down"
                    onClick={() => move(i, 1)}
                  >
                    Down
                  </Btn>
                  <Btn
                    disabled={busy}
                    onClick={() => act('unassignStops', { stopIds: [s.stopId] }, { done: 'Taken off the run.' })}
                  >
                    Take off run
                  </Btn>
                </>
              )}
            </Row>
          </StopCard>
        ))}
        {run.stops.length === 0 && <p className="text-sm">No stops on this run.</p>}
      </div>
    </Section>
  )
}

function Unassigned({ board }: { board: any }) {
  const { busy, error, info, act } = useAct()
  const [picked, setPicked] = useState<string[]>([])
  const [driverId, setDriverId] = useState('')
  const stops: any[] = board.unassigned
  const assign = async () => {
    const chosen = stops.filter((s) => picked.includes(s.stopId))
    const byRoute = new Map<string, string[]>()
    for (const s of chosen) byRoute.set(s.routeId, [...(byRoute.get(s.routeId) || []), s.stopId])
    const groups = [...byRoute.entries()]
    for (const [i, [routeId, stopIds]] of groups.entries()) {
      const r = await act(
        'assignStops',
        { stopIds, routeId, date: board.date, driverId },
        { done: 'Stops assigned.', refresh: i === groups.length - 1 },
      )
      if (!r) return
    }
    setPicked([])
  }
  return (
    <Section title={`Unassigned (${stops.length})`}>
      {stops.length === 0 && <p className="text-sm">Every stop for this day is on a run.</p>}
      <div className="grid gap-3">
        {stops.map((s) => (
          <StopCard key={s.stopId} stop={s}>
            {s.routeId ? (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={picked.includes(s.stopId)}
                  onChange={(e) =>
                    setPicked(e.target.checked ? [...picked, s.stopId] : picked.filter((x) => x !== s.stopId))
                  }
                />
                Select for a driver
              </label>
            ) : (
              <p className="text-sm">A locker stop has no route to assign.</p>
            )}
          </StopCard>
        ))}
      </div>
      {stops.length > 0 && (
        <div className="grid gap-3 rounded-md border p-3 sm:max-w-md">
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="assign-driver">
              Driver
            </label>
            <Sel id="assign-driver" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">Choose a driver</option>
              {board.drivers.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Sel>
          </div>
          <Btn primary disabled={busy || !picked.length || !driverId} onClick={assign}>
            {busy ? 'Assigning…' : `Assign ${picked.length} stop(s)`}
          </Btn>
        </div>
      )}
      <Msg error={error} info={info} />
    </Section>
  )
}

function Unload({ board, locations }: { board: any; locations: any[] }) {
  const { busy, error, info, act } = useAct()
  const [locationId, setLocationId] = useState('')
  if (!board.toUnload.length) return null
  return (
    <Section title={`Collected, to receive at a store (${board.toUnload.length})`}>
      <Sel aria-label="Receive at" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
        <option value="">Default store</option>
        {locations.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </Sel>
      <div className="grid gap-2">
        {board.toUnload.map((o: any) => (
          <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <span>
              Ticket {o.ticketNumber} · {o.customer.firstName} {o.customer.lastName} · {o.bagsIn} bag(s)
            </span>
            <Btn
              disabled={busy}
              onClick={() =>
                act(
                  'receiveAtLocation',
                  { orderIds: [o.id], locationId: locationId || undefined },
                  { done: `Ticket ${o.ticketNumber} received. Itemise it from the order page.` },
                )
              }
            >
              {busy ? 'Receiving…' : 'Receive at store'}
            </Btn>
          </div>
        ))}
      </div>
      <Msg error={error} info={info} />
    </Section>
  )
}

export function BoardRuns({ board, locations }: { board: any; locations: any[] }) {
  return (
    <div className="grid gap-6">
      <p className="text-sm">
        {dayLabel(board.date)} · {board.counts.total} stops · {board.counts.completed} done ·{' '}
        {board.counts.failed} failed · {board.counts.open} open
      </p>
      <Unassigned board={board} />
      {board.runs.map((r: any) => (
        <RunBlock key={r.runId} run={r} board={board} />
      ))}
      {board.runs.length === 0 && <p className="text-sm">No runs for this day yet.</p>}
      <Unload board={board} locations={locations} />
      {board.cancelled.length > 0 && (
        <Section title={`Cancelled (${board.cancelled.length})`}>
          {board.cancelled.map((s: any) => (
            <StopSummary key={s.stopId} stop={s} />
          ))}
        </Section>
      )}
    </div>
  )
}
