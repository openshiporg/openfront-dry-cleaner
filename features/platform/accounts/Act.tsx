'use client'
import { useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Btn, Field, Input, inputClass } from '../lib/ui'
import { runOp } from './run'

export const cents = (f: FormData, k: string) => Math.round(Number(f.get(k) || 0) * 100)
export const dollars = (n: number) => (n / 100).toFixed(2)

/**
 * One named command behind a form. The button is off while the command runs, the idempotency
 * key (when the command takes one) is kept until the command is answered, and a refusal that
 * asks for a manager shows a PIN box, then repeats the same command with the approval.
 */
export function Act({
  op,
  vars = {},
  values,
  label,
  children,
  approval,
  idempotent = false,
  after,
  compact = false,
  disabled = false,
  refresh = true,
  say,
}: {
  op: string
  vars?: Record<string, unknown>
  values?: (f: FormData) => Record<string, unknown>
  label: string
  children?: ReactNode
  approval?: { action: string; subjectId?: string; amount?: number; reason?: (f: FormData) => string }
  idempotent?: boolean
  after?: (data: any) => void
  compact?: boolean
  disabled?: boolean
  refresh?: boolean
  say?: (data: any) => string
}) {
  const router = useRouter()
  const key = useRef('')
  const flying = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [needsPin, setNeedsPin] = useState(false)
  return (
    <form
      className={compact ? 'flex flex-wrap items-end gap-2' : 'grid gap-3'}
      onSubmit={async (e) => {
        e.preventDefault()
        if (flying.current) return
        flying.current = true
        const f = new FormData(e.currentTarget)
        setPending(true)
        setError('')
        setInfo('')
        try {
          if (idempotent && !key.current) key.current = crypto.randomUUID()
          const payload: Record<string, unknown> = { ...vars, ...values?.(f), ...(idempotent ? { idempotencyKey: key.current } : {}) }
          if (needsPin && approval) {
            const a = await runOp('approveWithPin', {
              pin: String(f.get('pin') || ''),
              action: approval.action,
              subjectId: approval.subjectId,
              amount: approval.amount,
              reason: approval.reason?.(f) || undefined,
            })
            if (!a.success) throw new Error(a.error || 'Approval refused.')
            payload.approvalToken = a.data.approvalToken
          }
          const r = await runOp(op, payload)
          if (!r.success) {
            if (approval && /manager must approve/i.test(r.error || '')) setNeedsPin(true)
            throw new Error(r.error || 'This could not be done.')
          }
          key.current = ''
          setNeedsPin(false)
          setInfo(r.data?.replayed ? 'Already done. Nothing changed.' : say?.(r.data) || 'Saved.')
          after?.(r.data)
          if (refresh) router.refresh()
        } catch (err) {
          setError(err instanceof Error ? err.message : 'This could not be done.')
        } finally {
          flying.current = false
          setPending(false)
        }
      }}
    >
      {children}
      {needsPin && (
        <Field label="Manager PIN">
          <Input className={inputClass} name="pin" type="password" inputMode="numeric" autoComplete="off" required />
        </Field>
      )}
      <Btn type="submit" disabled={pending || disabled}>
        {pending ? 'Saving…' : needsPin ? 'Approve and ' + label.toLowerCase() : label}
      </Btn>
      {error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {error}
        </p>
      )}
      {info && (
        <p role="status" className="w-full text-sm">
          {info}
        </p>
      )}
    </form>
  )
}
