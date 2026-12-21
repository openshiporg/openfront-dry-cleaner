'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Page, Notice, useStore } from '../components/Shell'
import { command } from '../lib/api'

export function RepeatPickupPage({ pickup }: { pickup?: { token: string; date: string } }) {
  const store = useStore()
  const locked = useRef(false)
  const [state, setState] = useState<'ready' | 'pending' | 'done'>('ready')
  const [error, setError] = useState('')
  if (!pickup) return <Page title="Repeat pickup"><Notice error>This link is incomplete. Open the link in your pickup reminder.</Notice></Page>

  const { token, date } = pickup
  const label = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'))
  const hours = store?.customerCancelCutoffHours
  async function confirm() {
    if (locked.current) return
    locked.current = true
    setState('pending')
    setError('')
    try {
      const result = await command<{ skipped: string }>('skipRecurringPickup', '$token:String!,$date:String!', 'token:$token,date:$date', { token, date }, true)
      if (result?.skipped !== date) throw new Error()
      setState('done')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      setError(message.startsWith('It is too close to the pickup') ? 'The online cutoff has passed. Please call the shop.'
        : message === 'That date has passed.' ? message
        : 'We could not confirm this skip. Try again or contact the shop.')
      locked.current = false
      setState('ready')
    }
  }
  return <Page title="Repeat pickup">
    {state === 'done' ? <Notice>Pickup skipped for {label}.</Notice> : <div className="sf-form">
      <h2>Skip the pickup on {label}?</h2>
      <p>This skips one pickup only. Your repeat schedule continues.</p>
      <p>{hours == null ? 'The shop’s cancellation cutoff applies.' : hours === 0 ? 'You can skip until the pickup window starts.'
        : 'Online cutoff: ' + hours + (hours === 1 ? ' hour' : ' hours') + ' before the pickup window starts.'}</p>
      {error && <Notice error>{error}</Notice>}
      <Button type="button" disabled={state === 'pending'} onClick={confirm}>{state === 'pending' ? 'Skipping…' : 'Skip this pickup'}</Button>
    </div>}
    {store?.phone && <a className="sf-link" href={'tel:' + store.phone}>Call the shop</a>}
  </Page>
}
