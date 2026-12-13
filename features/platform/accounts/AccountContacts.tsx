'use client'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Btn, Field, Input, inputClass } from '../lib/ui'
import { Act } from './Act'
import { runOp } from './run'

type Contact = { contactId: string; name: string; email: string; phone: string; canPlaceOrders: boolean; canViewInvoices: boolean; canPay: boolean; hasLogin: boolean }

const text = (f: FormData, k: string) => String(f.get(k) ?? '')
const rights = (f: FormData) => ({ canPlaceOrders: f.get('canPlaceOrders') === 'on', canViewInvoices: f.get('canViewInvoices') === 'on', canPay: f.get('canPay') === 'on' })

function Rights({ c }: { c?: Partial<Contact> }) {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" name="canPlaceOrders" defaultChecked={c?.canPlaceOrders ?? true} /> Places orders</label>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" name="canViewInvoices" defaultChecked={c?.canViewInvoices ?? true} /> Reads invoices</label>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" name="canPay" defaultChecked={c?.canPay ?? false} /> Pays invoices</label>
    </div>
  )
}

function Details({ c }: { c?: Partial<Contact> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Name"><Input className={inputClass} name="name" required defaultValue={c?.name || ''} /></Field>
      <Field label="Email"><Input className={inputClass} name="email" type="email" defaultValue={c?.email || ''} /></Field>
      <Field label="Mobile"><Input className={inputClass} name="phone" type="tel" defaultValue={c?.phone || ''} /></Field>
    </div>
  )
}

function RemoveContact({ c }: { c: Contact }) {
  const router = useRouter()
  const flying = useRef(false)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!sure) return <Btn className="w-fit" onClick={() => setSure(true)}>Remove from account</Btn>
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>Remove {c.name}?{c.hasLogin ? ' Their login stops showing this account.' : ''}</span>
      <Btn
        variant="destructive"
        disabled={busy}
        onClick={async () => {
          if (flying.current) return
          flying.current = true
          setBusy(true)
          setError('')
          const r = await runOp('removeAccountContact', { contactId: c.contactId })
          flying.current = false
          setBusy(false)
          if (!r.success) return setError(r.error || 'This could not be done.')
          router.refresh()
        }}
      >
        {busy ? 'Removing…' : 'Yes, remove'}
      </Btn>
      <Btn disabled={busy} onClick={() => setSure(false)}>Keep</Btn>
      {error && <p role="alert" className="w-full text-destructive">{error}</p>}
    </div>
  )
}

function ContactRow({ c }: { c: Contact }) {
  const [open, setOpen] = useState(false)
  return (
    <article className="grid gap-3 rounded-lg border p-3" data-testid="contact">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="grid gap-1 text-sm">
          <b>{c.name}</b>
          <span className="text-muted-foreground">{[c.email, c.phone].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {c.hasLogin ? <Badge color="emerald">Has a login</Badge> : <Badge color="zinc">No login</Badge>}
          <span className="text-sm">{[c.canPlaceOrders && 'orders', c.canViewInvoices && 'invoices', c.canPay && 'pays'].filter(Boolean).join(', ') || 'no rights'}</span>
          <Btn onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</Btn>
        </span>
      </div>
      {open && (
        <div className="grid gap-4 border-t pt-3">
          <Act op="saveAccountContact" label="Save contact" values={(f) => ({ input: { id: c.contactId, name: text(f, 'name'), email: text(f, 'email'), phone: text(f, 'phone'), ...rights(f) } })} say={() => 'Contact saved.'}>
            <Details c={c} />
            <Rights c={c} />
          </Act>
          {c.hasLogin ? (
            <Act compact op="saveAccountContact" vars={{ input: { id: c.contactId, removeLogin: true } }} label="Take away the login" say={() => 'Login removed from this account.'} />
          ) : (
            <Act compact op="saveAccountContact" label="Give a login" values={(f) => ({ input: { id: c.contactId, login: { password: text(f, 'password') } } })} say={() => 'Login made. The contact signs in with their email and this first password.'}>
              <Field label="First password (8 or more characters)"><Input className={inputClass} name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
            </Act>
          )}
          <RemoveContact c={c} />
        </div>
      )}
    </article>
  )
}

export function AccountContacts({ accountId, contacts }: { accountId: string; contacts: Contact[] }) {
  const [adding, setAdding] = useState(false)
  const [login, setLogin] = useState(false)
  return (
    <div className="grid gap-3">
      {!contacts.length && <p className="text-sm">No contacts yet.</p>}
      {contacts.map((c) => <ContactRow key={c.contactId} c={c} />)}
      {!adding ? (
        <Btn className="w-fit" onClick={() => setAdding(true)}>Add a contact</Btn>
      ) : (
        <div className="grid gap-3 rounded-lg border p-3">
          <h3 className="font-semibold">New contact</h3>
          <Act
            op="saveAccountContact"
            label="Add contact"
            values={(f) => ({ input: { accountId, name: text(f, 'name'), email: text(f, 'email'), phone: text(f, 'phone'), ...rights(f), ...(login ? { login: { password: text(f, 'password') } } : {}) } })}
            say={(d) => (d.hasLogin ? 'Contact added with a login. They sign in with their email and the first password.' : 'Contact added.')}
            after={() => { setAdding(false); setLogin(false) }}
          >
            <Details />
            <Rights />
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="size-5" checked={login} onChange={(e) => setLogin(e.target.checked)} /> Give them a login to the account page (needs an email)
            </label>
            {login && <Field label="First password (8 or more characters)"><Input className={inputClass} name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>}
          </Act>
          <Btn className="w-fit" onClick={() => setAdding(false)}>Cancel</Btn>
        </div>
      )}
    </div>
  )
}
