'use client'
import Link from 'next/link'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { Notice, Status, label } from '../lib/ui'
import { runOp } from './api'

export const SERVICES: [string, string][] = [
  ['dry_clean', 'Dry cleaning'],
  ['laundry', 'Laundry'],
  ['wash_fold', 'Wash and fold'],
  ['press_only', 'Press only'],
  ['household', 'Household'],
  ['alteration', 'Alterations'],
  ['specialty', 'Specialty'],
]

export const OPEN = ['scheduled', 'assigned', 'en_route', 'arrived']

export const dayLabel = (date: string) =>
  date
    ? new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(new Date(date + 'T00:00:00Z'))
    : ''

export const windowText = (s: { windowStart?: string; windowEnd?: string }) =>
  s.windowStart ? `${s.windowStart} to ${s.windowEnd}` : 'during the day'

export const addressText = (s: any) =>
  [s.address1, s.address2, s.city, s.region, s.postalCode].filter(Boolean).join(', ')

export const toCents = (text: string) => {
  const n = Number(String(text).replace(/[^0-9.]/g, ''))
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}

export function Msg({ error, info }: { error?: string; info?: string }) {
  return (
    <>
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
      {info && <Notice>{info}</Notice>}
    </>
  )
}

export function Sel({ className = '', ...props }: ComponentProps<'select'>) {
  return (
    <select
      {...props}
      className={
        'h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm ' + className
      }
    />
  )
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>
}

/** A stop in one line of text plus its status. */
export function StopSummary({ stop }: { stop: any }) {
  const who = stop.customer ? `${stop.customer.firstName} ${stop.customer.lastName}`.trim() : stop.contactName
  return (
    <div className="min-w-0 break-words text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <b>{stop.kind === 'pickup' ? 'Pickup' : 'Delivery'}</b>
        <Status value={stop.status} />
        {stop.order && (
          <Link className="underline" href={'/dashboard/platform/orders/' + stop.orderId}>
            Ticket {stop.order.ticketNumber}
          </Link>
        )}
        <span>{windowText(stop)}</span>
      </div>
      <p>
        {who} · {stop.contactPhone}
      </p>
      <p>{stop.source === 'locker' ? `Locker ${stop.lockerNumber || ''} · ` : ''}{addressText(stop)}</p>
      {stop.instructions && <p>Note: {stop.instructions}</p>}
      {stop.bagCount > 0 && <p>{stop.bagCount} bag(s) collected</p>}
      {stop.photoCount > 0 && <p>{stop.photoCount} photo(s)</p>}
      {stop.status === 'failed' && (
        <p>
          Failed: {label(stop.failReason)}
          {stop.failNote ? ` (${stop.failNote})` : ''}
        </p>
      )}
    </div>
  )
}

/**
 * Open windows for a route or an address, read from `availableSlots`. The chosen
 * window is reported as { slotId, date }; null while nothing is chosen.
 */
export function SlotPicker({
  postalCode,
  routeId,
  kind,
  orderId,
  onChange,
  name = 'Window',
}: {
  postalCode?: string
  routeId?: string | null
  kind: 'pickup' | 'delivery'
  orderId?: string
  onChange: (v: { slotId: string; date: string } | null) => void
  name?: string
}) {
  const [state, setState] = useState<{ loading: boolean; error: string; days: any[]; served: boolean }>({
    loading: false,
    error: '',
    days: [],
    served: true,
  })
  const [value, setValue] = useState('')
  useEffect(() => {
    let live = true
    setValue('')
    onChange(null)
    if (!postalCode && !routeId) {
      setState({ loading: false, error: '', days: [], served: true })
      return
    }
    setState((s) => ({ ...s, loading: true, error: '' }))
    runOp('availableSlots', {
      postalCode: routeId ? undefined : postalCode,
      routeId: routeId || undefined,
      kind,
      days: 21,
      orderId,
    }).then((r) => {
      if (!live) return
      if (!r.success) return setState({ loading: false, error: r.error || 'Could not load windows.', days: [], served: true })
      setState({ loading: false, error: '', days: r.data.days || [], served: r.data.served !== false })
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postalCode, routeId, kind, orderId])
  const options = state.days.flatMap((d: any) =>
    d.slots
      .filter((s: any) => !s.full)
      .map((s: any) => ({
        key: `${d.date}|${s.slotId}`,
        text: `${dayLabel(d.date)} ${s.startTime} to ${s.endTime} (${s.left} left)`,
      })),
  )
  const fieldId = 'slot-' + name.replace(/\W+/g, '-')
  return (
    <div className="grid min-w-0 gap-2">
      <label className="text-sm font-medium" htmlFor={fieldId}>
        {name}
      </label>
      <Sel
        id={fieldId}
        value={value}
        disabled={state.loading || !options.length}
        onChange={(e) => {
          setValue(e.target.value)
          const [date, slotId] = e.target.value.split('|')
          onChange(e.target.value ? { date, slotId } : null)
        }}
      >
        <option value="">
          {state.loading
            ? 'Loading windows…'
            : options.length
              ? 'Choose a window'
              : routeId || postalCode
                ? 'No open windows'
                : 'Choose the address first'}
        </option>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.text}
          </option>
        ))}
      </Sel>
      {!state.served && <p className="text-sm">No route serves this address.</p>}
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
    </div>
  )
}
