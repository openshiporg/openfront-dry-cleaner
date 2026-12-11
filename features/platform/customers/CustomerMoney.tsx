'use client'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { runOperation } from '../lib/request'
import { Amount, cents, MoneyAction, PayLink, Reason } from '../money/MoneyAction'
import { Choice, Field, Input, Section } from '../lib/ui'
export function CustomerMoney({
  customerId,
  cards,
  connected,
}: {
  customerId: string
  cards: any[]
  connected: boolean
}) {
  const [url, setUrl] = useState(''),
    [setup, setSetup] = useState<any>(null),
    [message, setMessage] = useState('')
  const params = useSearchParams()
  const setupId = params?.get('card_setup')
  useEffect(() => {
    if (setupId)
      void runOperation('confirmCardSetup', { customerId, setupId }).then((r) =>
        setMessage(
          r.success
            ? 'Card saved. Refresh to see the card.'
            : r.error || 'Card confirmation failed.',
        ),
      )
  }, [customerId, setupId])
  return (
    <>
      <Section title="Sell account credit">
        <MoneyAction
          op="sellCredit"
          vars={{ customerId }}
          label="Sell credit"
          idempotent
          values={(f) => ({
            amount: cents(f),
            tender: String(f.get('tender')),
            reference: String(f.get('reference')),
          })}
          after={(d) => setUrl(d.url || '')}
        >
          <Amount />
          <Field label="Tender">
            <Choice name="tender">
              {[
                'cash',
                'check',
                'card_external',
                'bank_transfer',
                ...(connected ? ['card_online'] : []),
              ].map((t) => (
                <option key={t} value={t}>
                  {t.replaceAll('_', ' ')}
                </option>
              ))}
            </Choice>
          </Field>
          <Field label="Reference">
            <Input name="reference" />
          </Field>
        </MoneyAction>
        {url && <PayLink url={url} />}
      </Section>
      <Section title="Adjust credit">
        <MoneyAction
          op="adjustCredit"
          vars={{ customerId }}
          label="Adjust credit"
          idempotent
          approval={{ action: 'credit_adjust', subjectId: customerId }}
          values={(f) => ({
            amount: cents(f),
            kind: String(f.get('kind')),
            reason: String(f.get('reason')),
          })}
        >
          <Amount signed />
          <Field label="Kind">
            <Choice name="kind">
              {['goodwill', 'referral', 'adjustment'].map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </Choice>
          </Field>
          <Reason />
        </MoneyAction>
      </Section>
      <Section title="Saved cards">
        {message && <p role="status">{message}</p>}
        {!cards.length && <p>No saved cards.</p>}
        {cards.map((c) => (
          <div key={c.id}>
            <p>
              {c.brand} ending {c.last4} · {c.expMonth}/{c.expYear}
              {c.isDefault ? ' · Default' : ''}
            </p>
            <MoneyAction
              op="removeSavedCard"
              vars={{ customerId, cardId: c.id }}
              label="Remove card"
            />
          </div>
        ))}
        {connected && (
          <MoneyAction
            op="startCardSetup"
            vars={{ customerId }}
            label="Start card setup"
            after={setSetup}
          />
        )}{' '}
        {setup && (
          <div>
            <p>{setup.consentText}</p>
            <a className="underline" href={setup.url}>
              Continue to secure card setup
            </a>
          </div>
        )}
      </Section>
    </>
  )
}
