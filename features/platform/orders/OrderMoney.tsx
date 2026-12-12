'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { runOperation } from '../lib/request'
import { ActionForm } from '../lib/ActionForm'
import { Amount, cents, MoneyAction, Reason } from '../money/MoneyAction'
import { Btn, Choice, Field, Input, Section, Status, useFormat } from '../lib/ui'
export function OrderMoney({ order: o }: { order: any }) {
  const { money, date } = useFormat()
  const router = useRouter()
  const [detail, setDetail] = useState<any>(null),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false),
    [refund, setRefund] = useState<any>(null)
  async function load(id: string) {
    setPending(true)
    setError('')
    const r = await runOperation('paymentDetail', { id })
    if (r.success) setDetail(r.data)
    else setError(r.error || 'Payment unavailable.')
    setPending(false)
  }
  return (
    <>
      <Section title="Payments">
        {!o.allocations.length && <p>No payments yet.</p>}
        {o.allocations.map((a: any) => (
          <div className="flex flex-wrap gap-3 rounded border p-3" key={a.id}>
            <span>
              {a.payment.number} · {a.payment.tender} · {a.payment.status} · {money(a.amount)}
            </span>
            <a
              className="underline"
              target="_blank"
              rel="noreferrer"
              href={'/api/print/receipt/' + a.payment.id}
            >
              Receipt
            </a>
            <Btn disabled={pending} onClick={() => load(a.payment.id)}>
              Payment details / refund
            </Btn>
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
        {detail && (
          <div className="grid gap-4 rounded border p-4">
            <h3 className="font-semibold">Payment {detail.payment.number}</h3>
            <Status value={detail.payment.status} />
            {detail.payment.failureMessage && <p>{detail.payment.failureMessage}</p>}
            <p>Refundable {money(detail.refundableAmount)}</p>
            {detail.actions.settle && (
              <MoneyAction
                op="settlePayment"
                vars={{ paymentId: detail.payment.id }}
                label="Read payment from provider"
                after={() => load(detail.payment.id)}
              />
            )}
            {detail.actions.retry && (
              <MoneyAction
                op="retryCardCharge"
                vars={{ paymentId: detail.payment.id }}
                label="Retry failed card charge"
                after={() => load(detail.payment.id)}
              />
            )}
            {detail.actions.refund && (
              <MoneyAction
                key={detail.payment.id}
                op="refundPayment"
                vars={{ paymentId: detail.payment.id, orderId: o.id }}
                label="Refund payment"
                approval={{ action: 'refund', subjectId: detail.payment.id }}
                idempotent
                values={(f) => ({
                  amount: cents(f),
                  reason: String(f.get('reason')),
                  method: String(f.get('method')),
                })}
                after={(d) => {
                  setRefund(d)
                  void load(detail.payment.id)
                }}
              >
                <Amount max={detail.refundableAmount} />
                <Field label="Refund method">
                  <Choice name="method">
                    {detail.refundMethods.map((m: string) => (
                      <option key={m} value={m}>
                        {m.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </Choice>
                </Field>
                <Reason />
              </MoneyAction>
            )}
            {refund && (
              <p role="status">
                Refund {refund.refundId} · {refund.status} · {money(refund.amount)}
              </p>
            )}
            {detail.payment.refunds.map((r: any) => (
              <div key={r.id} className="grid gap-2">
                <p>
                  {r.id} · {money(r.amount)} · {r.status} · {r.reason}
                </p>
                {['unknown', 'pending'].includes(r.status) && (
                  <MoneyAction
                    op="settleRefund"
                    vars={{ refundId: r.id }}
                    label="Read refund from provider"
                    after={() => load(detail.payment.id)}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title="Photos">
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault()
            setPending(true)
            setError('')
            const f = new FormData(e.currentTarget)
            const image = f.get('image')
            const body = new FormData()
            body.set(
              'operations',
              JSON.stringify({
                query:
                  'mutation($orderId:ID!,$kind:String,$garmentId:ID,$image:Upload!){addOrderPhoto(orderId:$orderId,kind:$kind,garmentId:$garmentId,image:$image){success error data}}',
                variables: {
                  orderId: o.id,
                  kind: f.get('kind'),
                  garmentId: ['', '__default'].includes(String(f.get('garmentId') || '')) ? null : f.get('garmentId'),
                  image: null,
                },
              }),
            )
            body.set('map', JSON.stringify({ '0': ['variables.image'] }))
            body.set('0', image as File)
            try {
              const response = await fetch('/api/graphql', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Apollo-Require-Preflight': 'true' },
                body,
              })
              const b = await response.json()
              if (!b.data?.addOrderPhoto?.success)
                throw Error(
                  b.data?.addOrderPhoto?.error || b.errors?.[0]?.message || 'Upload failed.',
                )
              router.refresh()
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Upload failed.')
            } finally {
              setPending(false)
            }
          }}
        >
          <Field label="Photo">
            <Input
              name="image"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic"
              required
            />
          </Field>
          <Field label="Photo kind">
            <Choice name="kind">
              <option value="intake">Intake</option>
              <option value="damage">Damage</option>
              <option value="pickup_proof">Pickup proof</option>
            </Choice>
          </Field>
          <Field label="Piece (optional)">
            <Choice name="garmentId">
              <option value="">Whole order</option>
              {o.garments.map((g: any) => (
                <option key={g.id} value={g.id}>
                  {g.code}
                </option>
              ))}
            </Choice>
          </Field>
          <Btn type="submit" disabled={pending}>
            Upload photo
          </Btn>
        </form>
        {o.photos.map((p: any) => (
          <div className="grid gap-2 rounded border p-3" key={p.id}>
            <a className="underline" href={p.url} target="_blank" rel="noreferrer">
              {p.kind} · {date(p.at)}
            </a>
            {['intake', 'damage'].includes(p.kind) && (
              <ActionForm op="removeOrderPhoto" vars={{ photoId: p.id }} label="Remove photo" />
            )}
          </div>
        ))}
      </Section>
      <Section title="Send a piece back">
        <ActionForm
          op="sendBackGarment"
          label="Send piece back"
          toVars={(f) => ({
            code: String(f.get('code')),
            reason: String(f.get('reason')),
            note: String(f.get('note')),
          })}
        >
          <Field label="Piece">
            <Choice name="code">
              {o.garments
                .filter((g: any) => !['released', 'cancelled'].includes(g.stage))
                .map((g: any) => (
                  <option key={g.id} value={g.code}>
                    {g.code} · {g.description}
                  </option>
                ))}
            </Choice>
          </Field>
          <Field label="Reason">
            <Choice name="reason">
              {['stain_remains', 'press', 'crease', 'button', 'other'].map((r) => (
                <option key={r} value={r}>
                  {r.replaceAll('_', ' ')}
                </option>
              ))}
            </Choice>
          </Field>
          <Field label="Note (required for other)">
            <Input name="note" />
          </Field>
        </ActionForm>
      </Section>
    </>
  )
}
