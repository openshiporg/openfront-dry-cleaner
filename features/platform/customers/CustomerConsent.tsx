'use client'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Choice, Field, Input, Section, inputClass, label, useFormat } from '../lib/ui'
import { Act } from '../accounts/Act'

const SOURCES: Record<string, string> = { pickup_form: 'the pickup form', account: 'their account', counter: 'at the counter', staff_entry: 'entered by staff' }
const SCOPES: [string, string][] = [
  ['delivery_only', 'Delivery and online orders only'],
  ['always', 'All orders, including at the counter'],
]

type Customer = { id: string; smsOptIn: boolean; smsConsentAt: string | null; smsConsentSource: string; autoChargeScope: string; autoChargeConsentAt: string | null; phone: string }

/**
 * What the customer has agreed to: text messages, and automatic charges to a saved card. Staff record a yes the customer
 * gave them (in person or on paper), or switch either off. The wording is the store's own; it is shown so it can be read to them.
 */
export function CustomerConsent({ customer: c, cards, autoText, autoTextId, smsText }: { customer: Customer; cards: any[]; autoText: string; autoTextId: string; smsText: string }) {
  const { date } = useFormat()
  const [read, setRead] = useState(false)
  const auto = c.autoChargeScope && c.autoChargeScope !== 'none'
  return (
    <Section title="Messages and automatic charges">
      <div className="grid gap-3 rounded-lg border p-3" data-testid="sms-consent">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <b>Text messages</b>
          {c.smsOptIn ? <Badge color="emerald">Agreed</Badge> : <Badge color="zinc">Not agreed</Badge>}
          {c.smsOptIn && (
            <span className="text-muted-foreground">
              {c.smsConsentAt ? date(c.smsConsentAt) : ''}
              {c.smsConsentSource ? ` · ${SOURCES[c.smsConsentSource] || label(c.smsConsentSource)}` : ''}
            </span>
          )}
        </div>
        {c.smsOptIn ? (
          <Act compact op="setCustomerSmsConsent" vars={{ customerId: c.id, optIn: false, source: 'staff_entry' }} label="Stop text messages" values={(f) => ({ note: String(f.get('note') || '') })} say={() => 'Texts stopped for this customer.'}>
            <Field label="Note (optional)"><Input className={inputClass} name="note" placeholder="Asked at the counter" /></Field>
          </Act>
        ) : (
          <>
            {smsText && <p className="whitespace-pre-line rounded-md bg-muted/40 p-3 text-sm">{smsText}</p>}
            {!c.phone && <p className="text-sm">There is no mobile number on this profile yet.</p>}
            <Act
              op="setCustomerSmsConsent"
              vars={{ customerId: c.id, optIn: true }}
              label="Record their yes to texts"
              values={(f) => ({ source: String(f.get('source') || 'staff_entry'), note: String(f.get('note') || '') })}
              say={() => 'Recorded. The customer now gets texts about their orders.'}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="How they said yes">
                  <Choice name="source" defaultValue="staff_entry">
                    <option value="staff_entry">Signed form, typed in by staff</option>
                    <option value="counter">Told me at the counter</option>
                  </Choice>
                </Field>
                <Field label="Note (optional)"><Input className={inputClass} name="note" /></Field>
              </div>
            </Act>
          </>
        )}
      </div>
      <div className="grid gap-3 rounded-lg border p-3" data-testid="auto-consent">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <b>Automatic charges to a saved card</b>
          {auto ? <Badge color="emerald">{SCOPES.find(([v]) => v === c.autoChargeScope)?.[1] || label(c.autoChargeScope)}</Badge> : <Badge color="zinc">Not agreed</Badge>}
          {auto && c.autoChargeConsentAt && <span className="text-muted-foreground">{date(c.autoChargeConsentAt)}</span>}
        </div>
        {auto ? (
          <Act compact op="setCustomerAutoChargeConsent" vars={{ customerId: c.id, scope: 'none' }} label="Withdraw automatic charges" values={(f) => ({ note: String(f.get('note') || '') })} say={() => 'Withdrawn. The card is no longer charged automatically.'}>
            <Field label="Note (optional)"><Input className={inputClass} name="note" placeholder="Customer asked by phone" /></Field>
          </Act>
        ) : !cards.length ? (
          <p className="text-sm">The customer needs a saved card first. Saving a card does not agree to automatic charges.</p>
        ) : !autoText ? (
          <p className="text-sm">The store has no wording for automatic charges yet. Add it in Policies first.</p>
        ) : (
          <>
            <p className="text-sm">Read this to the customer, or have them read it. Record it only if they agree.</p>
            <p className="whitespace-pre-line rounded-md bg-muted/40 p-3 text-sm">{autoText}</p>
            <Act
              op="setCustomerAutoChargeConsent"
              vars={{ customerId: c.id, textId: autoTextId }}
              label="Record their agreement"
              disabled={!read}
              values={(f) => ({ scope: String(f.get('scope') || 'delivery_only'), note: String(f.get('note') || '') })}
              say={(d) => `Recorded: ${SCOPES.find(([v]) => v === d.autoChargeScope)?.[1].toLowerCase() || d.autoChargeScope}.`}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Which orders">
                  <Choice name="scope" defaultValue="delivery_only">
                    {SCOPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  </Choice>
                </Field>
                <Field label="How they agreed (required)"><Input className={inputClass} name="note" required minLength={3} placeholder="In person, signed form…" /></Field>
              </div>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" className="size-5" checked={read} onChange={(e) => setRead(e.target.checked)} /> The customer read these words and agreed
              </label>
            </Act>
          </>
        )}
      </div>
    </Section>
  )
}
