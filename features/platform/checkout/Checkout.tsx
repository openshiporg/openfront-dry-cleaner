'use client'
import { Input } from '../lib/ui'
import { MoneyAction, PayLink } from '../money/MoneyAction'
import Link from 'next/link'
import { Banknote, CreditCard, Receipt, CheckCircle2, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Status, useFormat, count } from '../lib/ui'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CustomerPicker } from '../customers/CustomerPicker'
import { runOperation } from '../lib/request'
import { Btn, Field, inputClass, Section } from '../lib/ui'
export function Checkout({
  initial,
  prepay,
  connected = false,
}: {
  initial?: any
  prepay?: any
  connected?: boolean
}) {
  const router = useRouter()
  const { money } = useFormat()
  const [current, setData] = useState<any>(null)
  const data = current || initial
  const [selected, setSelected] = useState<string[]>(
    prepay ? [prepay.id] : (initial?.ready || []).map((o: any) => o.id),
  )
  const [tender, setTender] = useState('cash')
  const [amount, setAmount] = useState('')
  const [handed, setHanded] = useState('')
  const [reference, setReference] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<any>(null)
  const [scan, setScan] = useState('')
  const [payUrl, setPayUrl] = useState('')
  const key = useRef('')
  const orders = data
    ? [
        ...data.ready,
        ...(prepay && !data.ready.some((o: any) => o.id === prepay.id)
          ? [data.inProgress.find((o: any) => o.id === prepay.id) || prepay]
          : []),
      ]
    : []
  const chosen = orders.filter((o: any) => selected.includes(o.id))
  const due = chosen.reduce(
    (n: number, o: any) => n + (o.postedToAccountAt ? 0 : Math.max(o.balanceAmount, 0)),
    0,
  )
  const currency = data?.currencyCode || 'USD'
  async function pick(c: any) {
    setPending(true)
    const r = await runOperation('readyOrdersForCustomer', { customerId: c.id })
    setPending(false)
    setReceipt(null)
    key.current = ''
    if (r.success) {
      setData(r.data)
      setSelected(r.data.ready.map((o: any) => o.id))
      setError('')
    } else setError(r.error || 'Could not load ready orders.')
  }
  async function pay() {
    setPending(true)
    setError('')
    if (!key.current) key.current = crypto.randomUUID()
    const r = await runOperation('recordPayment', {
      orderIds: selected,
      tender,
      ...(amount ? { amount: Math.round(Number(amount) * 100) } : {}),
      ...(handed ? { tenderedAmount: Math.round(Number(handed) * 100) } : {}),
      reference,
      idempotencyKey: key.current,
    })
    if (!r.success) {
      setPending(false)
      setError(r.error || 'Payment not recorded. Check the ticket before retrying.')
      return
    }
    setReceipt(r.data)
    key.current = ''
    setHanded('')
    setAmount('')
    setReference('')
    const refresh = await runOperation('readyOrdersForCustomer', { customerId: data.customer.id })
    if (refresh.success) setData(refresh.data)
    setPending(false)
    router.refresh()
  }
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <div className="grid min-w-0 content-start gap-4">
        <Section title="Find pickup">
          <CustomerPicker selected={data?.customer} onSelect={pick} allowAdd={false} />
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              const r = await runOperation('orderDetail', { ticketNumber: scan })
              if (r.success) await pick(r.data.order.customer)
              else setError(r.error || 'Ticket not found.')
            }}
          >
            <Input
              className={inputClass}
              aria-label="Scan or type ticket"
              placeholder="Scan or type ticket"
              value={scan}
              onChange={(e) => setScan(e.target.value)}
            />
            <Btn type="submit">Find</Btn>
          </form>
        </Section>
        {data && (
          <Section title="Ready orders">
            {!orders.length && <p>No ready orders for this customer.</p>}
            {orders.map((o: any) => (
              <label key={o.id} className="flex items-start gap-3 rounded border p-3">
                <Input
                  type="checkbox"
                  className="mt-1"
                  checked={selected.includes(o.id)}
                  onChange={(e) => {
                    setSelected(
                      e.target.checked ? [...selected, o.id] : selected.filter((id) => id !== o.id),
                    )
                    setReceipt(null)
                    key.current = ''
                  }}
                />
                <span className="grid gap-1 text-sm">
                  <Link
                    className="font-semibold underline"
                    href={'/dashboard/platform/orders/' + o.id}
                  >
                    Ticket {o.ticketNumber}
                  </Link>
                  <span>
                    Rack {o.rackLabel || 'not set'} · {count(o.pieceCount, 'piece')} ·{' '}
                    {count(o.bagsOut || 0, 'bag')}
                  </span>
                  <span className="flex items-center gap-2">
                    <Status value={o.status} />
                    <Status value={o.paymentStatus} />
                    <span className="ml-auto font-medium">{money(o.balanceAmount, currency)}</span>
                  </span>
                </span>
              </label>
            ))}
            {data.inProgress.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {data.inProgress.length} orders still in progress.
              </p>
            )}
          </Section>
        )}
      </div>
      <div className="grid min-w-0 content-start gap-4">
        {data && (
          <Section title="Payment">
            <p className="text-2xl font-semibold">Due {money(due, currency)}</p>
            <p className="text-sm">
              {count(selected.length, 'ticket')} selected · Account credit{' '}
              {money(data.customer.creditBalanceAmount, currency)}
            </p>
            {due > 0 && connected && (
              <div className="grid gap-3">
                <MoneyAction
                  op="chargeCardOnFile"
                  vars={{ orderIds: selected }}
                  label="Charge card on file"
                  idempotent
                  after={async (d) => {
                    setReceipt(d)
                    const r = await runOperation('readyOrdersForCustomer', {
                      customerId: data.customer.id,
                    })
                    if (r.success) setData(r.data)
                  }}
                />
                <MoneyAction
                  op="startCounterCheckout"
                  vars={{ orderIds: selected }}
                  label="Create payment link"
                  after={(d) => setPayUrl(d.url)}
                />
                {payUrl && <PayLink url={payUrl} />}
                <Btn
                  onClick={async () => {
                    const r = await runOperation('readyOrdersForCustomer', {
                      customerId: data.customer.id,
                    })
                    if (r.success) setData(r.data)
                    else setError(r.error || 'Could not refresh payment state.')
                  }}
                >
                  Refresh payment state
                </Btn>
              </div>
            )}
            {due > 0 && (
              <>
                <div role="group" aria-label="Tender" className="grid grid-cols-2 gap-3">
                  {[
                    ['cash', 'Cash', Banknote],
                    ['check', 'Check', Receipt],
                    ['card_external', 'Card terminal', CreditCard],
                    ['bank_transfer', 'Bank transfer', CreditCard],
                    ['account_credit', 'Account credit', Wallet],
                  ]
                    .filter(([t]) =>
                      t === 'account_credit'
                        ? data.customer.creditBalanceAmount > 0
                        : data.acceptedTenders.includes(t),
                    )
                    .map(([value, title, Icon]) => {
                      const TenderIcon = Icon as typeof Banknote
                      return (
                        <Btn
                          key={String(value)}
                          primary={tender === value}
                          aria-pressed={tender === value}
                          className="h-20 flex-col gap-2"
                          onClick={() => setTender(String(value))}
                        >
                          <TenderIcon className="size-5" />
                          {String(title)}
                        </Btn>
                      )
                    })}
                </div>
                <Field label="Amount to apply (blank pays balance)">
                  <Input
                    className={inputClass}
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Field>
                {tender === 'cash' && (
                  <>
                    <Field label="Cash handed over">
                      <Input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.01"
                        value={handed}
                        onChange={(e) => setHanded(e.target.value)}
                      />
                    </Field>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
                      <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">
                        Change due
                      </p>
                      <p className="mt-1 text-3xl font-semibold tabular-nums text-emerald-900 dark:text-emerald-200">
                        {money(
                          Math.max(
                            0,
                            Math.round(Number(handed) * 100) -
                              (amount ? Math.round(Number(amount) * 100) : due),
                          ),
                          currency,
                        )}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">Before any cash rounding</p>
                    </div>
                  </>
                )}
                <Field label="Reference">
                  <Input
                    className={inputClass}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </Field>
                <Btn
                  primary
                  className="h-14 w-full text-base"
                  disabled={pending || !selected.length}
                  onClick={pay}
                >
                  <Banknote className="size-5" />
                  {pending ? 'Recording…' : 'Record payment'}
                </Btn>
              </>
            )}
            {receipt && (
              <div className="grid gap-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="size-5 text-emerald-600" />
                  Payment {receipt.status || 'recorded'} · {receipt.number}
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Change due</p>
                  <p className="text-3xl font-semibold tabular-nums">
                    {money(receipt.changeDueAmount, currency)}
                  </p>
                </div>
                <Button asChild variant="outline" className="h-12">
                  <a
                    target="_blank"
                    rel="noreferrer"
                    href={'/api/print/receipt/' + receipt.paymentId}
                  >
                    <Receipt className="size-4" />
                    Open receipt / print
                  </a>
                </Button>
              </div>
            )}
            {due === 0 &&
              chosen.length > 0 &&
              chosen.every((o: any) => ['ready', 'unclaimed'].includes(o.status)) && (
                <Btn
                  primary
                  className="h-14 w-full text-base"
                  disabled={pending}
                  onClick={async () => {
                    setPending(true)
                    const r = await runOperation('releaseOrder', { orderIds: selected })
                    setPending(false)
                    if (!r.success) setError(r.error || 'Could not release.')
                    else {
                      setSelected([])
                      await pick(data.customer)
                      router.refresh()
                    }
                  }}
                >
                  Release selected orders
                </Btn>
              )}
          </Section>
        )}
        {error && (
          <p className="rounded border p-3" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
