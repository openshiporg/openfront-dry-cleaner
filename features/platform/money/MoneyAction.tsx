'use client'
import { useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { runOperation } from '../lib/request'
import { Btn, Field, Input } from '../lib/ui'

/** Retain the attempt key on uncertain delivery. Never retry a charge automatically. */
export function MoneyAction({
  op,
  vars = {},
  label,
  children,
  values,
  approval,
  after,
  idempotent = false,
}: {
  op: string
  vars?: Record<string, unknown>
  label: string
  children?: ReactNode
  values?: (f: FormData) => Record<string, unknown>
  approval?: { action: string; subjectId?: string }
  after?: (d: any) => void
  idempotent?: boolean
}) {
  const key = useRef(''),
    snapshot = useRef<Record<string, unknown> | null>(null)
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [info, setInfo] = useState(''),
    [needsPin, setNeedsPin] = useState(false)
  const router = useRouter()
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        setPending(true)
        setError('')
        setInfo('')
        try {
          if (!key.current) key.current = crypto.randomUUID()
          const payload = snapshot.current || {
            ...vars,
            ...values?.(f),
            ...(idempotent ? { idempotencyKey: key.current } : {}),
          }
          snapshot.current = payload
          let approvalToken
          if (needsPin && approval) {
            const a = await runOperation('approveWithPin', {
              ...approval,
              pin: String(f.get('pin')),
              amount: payload.amount,
              reason: payload.reason,
            })
            if (!a.success) throw Error(a.error || 'Approval refused.')
            approvalToken = a.data.approvalToken
          }
          const r = await runOperation(op, {
            ...payload,
            ...(approvalToken ? { approvalToken } : {}),
          })
          if (!r.success) {
            if (approval && r.error?.includes('manager must approve')) setNeedsPin(true)
            throw Error(r.error || 'Action refused.')
          }
          key.current = ''
          snapshot.current = null
          setNeedsPin(false)
          setInfo(
            r.data.status
              ? `Status: ${r.data.status.replaceAll('_', ' ')}${r.data.failureMessage ? ' · ' + r.data.failureMessage : ''}`
              : 'Saved.',
          )
          after?.(r.data)
          router.refresh()
        } catch (e) {
          setError(
            e instanceof Error ? e.message : 'Action failed. Check the record before retrying.',
          )
        } finally {
          setPending(false)
        }
      }}
    >
      {children}
      {needsPin && (
        <Field label="Manager PIN">
          <Input name="pin" type="password" autoComplete="off" required />
        </Field>
      )}
      <Btn type="submit" disabled={pending}>
        {pending ? 'Saving…' : needsPin ? 'Approve and ' + label.toLowerCase() : label}
      </Btn>
      {error && <p role="alert">{error}</p>}
      {info && <p role="status">{info}</p>}
    </form>
  )
}
export const cents = (f: FormData, k = 'amount') => Math.round(Number(f.get(k)) * 100)
export function Amount({
  label = 'Amount',
  name = 'amount',
  max,
  signed = false,
}: {
  label?: string
  name?: string
  max?: number
  signed?: boolean
}) {
  return (
    <Field label={label}>
      <Input
        name={name}
        type="number"
        step="0.01"
        min={signed ? undefined : '0.01'}
        max={max === undefined ? undefined : max / 100}
        required
      />
    </Field>
  )
}
export function Reason() {
  return (
    <Field label="Reason">
      <Input name="reason" required />
    </Field>
  )
}
export function PayLink({ url }: { url: string }) {
  return (
    <div className="grid min-w-0 gap-3 rounded border p-4">
      <p>Payment link</p>
      <a className="break-all underline" href={url} target="_blank" rel="noreferrer">
        {url}
      </a>
      <Btn
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
          } catch {
            window.prompt('Copy payment link', url)
          }
        }}
      >
        Copy link
      </Btn>
      <p className="text-sm">
        Payment is not complete until the provider confirms it. Refresh the order before releasing.
      </p>
    </div>
  )
}
