'use client'
import { useRef, useState } from 'react'

/**
 * Wedge scanners type fast and press Enter. Every code is queued and sent in order,
 * so a scan is never dropped while the previous one is still on its way.
 */
export function useScanQueue(send: (code: string) => Promise<void>) {
  const input = useRef<HTMLInputElement>(null)
  const queue = useRef<string[]>([])
  const busy = useRef(false)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)

  async function submit() {
    const typed = code.trim()
    if (!typed) return
    setCode('')
    queue.current.push(typed)
    if (busy.current) return
    busy.current = true
    setPending(true)
    while (queue.current.length) {
      await send(queue.current.shift() as string)
    }
    busy.current = false
    setPending(false)
    const active = document.activeElement
    if (!active || active === document.body || active === input.current) input.current?.focus()
  }

  return { input, code, setCode, pending, submit }
}
