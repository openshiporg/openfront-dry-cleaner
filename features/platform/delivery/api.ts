'use client'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { documentFor, type Command } from './ops'
export type { Command }

const connection: Command = {
  success: false,
  error: 'Connection problem. Check the stop or order before trying again.',
  data: null,
}

export async function runOp(op: string, variables: Record<string, unknown> = {}): Promise<Command> {
  try {
    const response = await fetch('/api/graphql', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: documentFor(op), variables }),
    })
    if (!response.ok) return connection
    const body = await response.json()
    return (
      body.data?.[op] ?? {
        success: false,
        error: body.errors?.[0]?.message || 'The operation could not be completed. Refresh and try again.',
        data: null,
      }
    )
  } catch {
    return connection
  }
}

/** A proof photo for a stop (addOrderPhoto with stopId). */
export async function uploadStopPhoto(
  orderId: string,
  stopId: string,
  kind: string,
  file: File,
): Promise<Command> {
  const body = new FormData()
  body.set(
    'operations',
    JSON.stringify({
      query:
        'mutation($orderId:ID!,$kind:String,$stopId:ID,$image:Upload!){addOrderPhoto(orderId:$orderId,kind:$kind,stopId:$stopId,image:$image){success error data}}',
      variables: { orderId, kind, stopId, image: null },
    }),
  )
  body.set('map', JSON.stringify({ '0': ['variables.image'] }))
  body.set('0', file)
  try {
    const response = await fetch('/api/graphql', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Apollo-Require-Preflight': 'true' },
      body,
    })
    const b = await response.json()
    return (
      b.data?.addOrderPhoto ?? {
        success: false,
        error: b.errors?.[0]?.message || 'Photo upload failed.',
        data: null,
      }
    )
  } catch {
    return { success: false, error: 'Photo upload failed. Try again.', data: null }
  }
}

export const newKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `k-${Date.now()}-${Math.random().toString(36).slice(2)}`

/**
 * One action at a time: `busy` is set before the request and cleared after, so a double click
 * is ignored. A successful action refreshes the page data.
 */
export function useAct() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const lock = useRef(false)
  async function act(
    op: string,
    variables: Record<string, unknown>,
    options: { done?: string; refresh?: boolean; after?: (data: any) => void } = {},
  ) {
    if (lock.current) return null
    lock.current = true
    setBusy(true)
    setError('')
    setInfo('')
    try {
      const r = await runOp(op, variables)
      if (!r.success) {
        setError(r.error || 'Could not complete this action.')
        return null
      }
      if (options.done) setInfo(options.done)
      options.after?.(r.data)
      if (options.refresh !== false) router.refresh()
      return r
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, error, info, setError, setInfo, act }
}
