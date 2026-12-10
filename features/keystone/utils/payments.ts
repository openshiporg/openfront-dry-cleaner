import type { Order, PrismaClient, StoreSettings } from '@prisma/client'

import type { Session } from '../access'
import { CommandError, assertAtLocation, cleanText, getSettings, guarded, idList, locks, moneyDate, nextNumber, orderEvent, requireKey, requireStaff, roundDiv, transaction, wholeAmount, type Actor, type Tx } from './business'
import { writeCredit } from './ledger'
import { fmtMoney, flush, type Outbox } from './notify'
import { cashRoundingStep, recalcOrder } from './pricing'

/** Tenders the counter records by hand: the money is real and already in the shop's hands. */
export const COUNTER_TENDERS = ['cash', 'check', 'card_external', 'bank_transfer', 'account_credit'] as const
export type CounterTender = (typeof COUNTER_TENDERS)[number]

export const TENDER_LABELS: Record<string, string> = { cash: 'cash', check: 'check', card_external: 'card', bank_transfer: 'bank transfer', account_credit: 'account credit', card_online: 'card', card_on_file: 'card on file' }

export const MANUAL_PROVIDER = 'pp_manual'
export const STRIPE_PROVIDER = 'pp_stripe'

export type PaymentInput = { orderIds: string[]; tender: string; amount?: number | null; tenderedAmount?: number | null; reference?: string | null; idempotencyKey: string }

const CLOSED = ['cancelled', 'disposed']

/** Orders to be paid together: locked in id order, one customer, nothing on an invoice. */
export async function payableOrders(tx: Tx, session: Session | undefined, orderIds: string[], key?: string) {
  if (key) await locks.keyAndOrders(tx, key, orderIds)
  else await locks.orders(tx, orderIds)
  const orders = await tx.order.findMany({ where: { id: { in: orderIds } } })
  if (orders.length !== orderIds.length) throw new CommandError('One of those orders was not found.')
  const sorted = orderIds.map((id) => orders.find((o) => o.id === id)!)
  for (const o of sorted) {
    assertAtLocation(session, o.intakeLocationId, o.currentLocationId, o.processingLocationId)
    if (CLOSED.includes(o.status)) throw new CommandError(`Order ${o.ticketNumber} is ${o.status}.`)
    if (o.needsDetail) throw new CommandError(`Order ${o.ticketNumber} has not been itemised yet, so it has no total.`)
    if (o.invoiceId || o.postedToAccountAt) throw new CommandError(`Order ${o.ticketNumber} is billed to an account. Take the payment against the invoice.`)
  }
  if (new Set(sorted.map((o) => o.customerId)).size > 1) throw new CommandError('Those orders belong to different customers. Take one payment per customer.')
  return sorted
}

/** The row of the built-in provider never changes once it exists, so its id is looked up once per server process. */
let manualProvider: string | null = null
async function manualProviderId(tx: Tx) {
  if (!manualProvider) manualProvider = (await tx.paymentProvider.findUnique({ where: { code: MANUAL_PROVIDER }, select: { id: true } }))?.id ?? null
  return manualProvider
}

export type TakenPayment = { paymentId: string; number: string; amount: number; tender: string; changeDueAmount: number; roundingAmount: number; replayed: boolean; orders: Array<{ orderId: string; ticketNumber: string; paidAmount: number; balanceAmount: number; paymentStatus: string }> }

/**
 * Records money handed over at the counter against one or several orders, inside
 * the caller's transaction (orders already locked by `payableOrders`). One
 * `Payment`, one allocation per order, each order recomputed.
 */
export async function takeCounterPayment(tx: Tx, actor: Actor | null, settings: StoreSettings, orders: Order[], input: Omit<PaymentInput, 'orderIds'>, outbox: Outbox): Promise<TakenPayment> {
  const key = requireKey(input.idempotencyKey)
  const tender = cleanText(input.tender, 30) as CounterTender
  if (!COUNTER_TENDERS.includes(tender)) throw new CommandError('Choose how the customer is paying.')
  const accepted = Array.isArray(settings.acceptedTenders) ? (settings.acceptedTenders as string[]) : []
  if (tender !== 'account_credit' && !accepted.includes(tender)) throw new CommandError(`This store does not accept ${TENDER_LABELS[tender]}. Change it in Settings, Payments.`)

  const prior = await tx.payment.findUnique({ where: { idempotencyKey: key }, include: { allocations: { include: { order: { select: { id: true, ticketNumber: true, paidAmount: true, balanceAmount: true, paymentStatus: true } } } } } })
  if (prior) return { paymentId: prior.id, number: prior.number, amount: prior.amount, tender: prior.tender, changeDueAmount: 0, roundingAmount: prior.roundingAmount, replayed: true, orders: prior.allocations.map((a) => ({ orderId: a.order.id, ticketNumber: a.order.ticketNumber, paidAmount: a.order.paidAmount, balanceAmount: a.order.balanceAmount, paymentStatus: a.order.paymentStatus })) }

  let due = orders.reduce((n, o) => n + Math.max(o.balanceAmount, 0), 0)
  if (due <= 0) throw new CommandError('Nothing is owed on those orders.')
  let amount = input.amount == null ? due : wholeAmount(input.amount, 'The amount', { min: 1 })
  if (amount > due) throw new CommandError(`Only ${fmtMoney(due, settings)} is owed. Enter the amount owed; give change from the amount handed over.`)

  // Cash rounding (countries without small coins): only when cash settles everything that is owed.
  let roundingAmount = 0
  const step = tender === 'cash' && settings.cashRoundingScope === 'cash_only' ? cashRoundingStep(settings) : 0
  if (step > 0 && amount === due) {
    const rounded = roundDiv(due, step) * step
    roundingAmount = rounded - due
    const target = [...orders].sort((a, b) => b.balanceAmount - a.balanceAmount)[0]
    if (roundingAmount !== 0 && rounded > 0 && target.balanceAmount + roundingAmount >= 0) {
      await tx.orderAdjustment.create({ data: { orderId: target.id, kind: 'rounding', label: 'Cash rounding', baseAmount: roundingAmount, amount: roundingAmount, isManual: true } })
      await recalcOrder(tx, target.id)
      target.balanceAmount += roundingAmount
      due = rounded
      amount = rounded
    } else roundingAmount = 0
  }
  const tendered = input.tenderedAmount == null ? amount : wholeAmount(input.tenderedAmount, 'The amount handed over')
  if (tender === 'cash' && tendered < amount) throw new CommandError('The cash handed over is less than the amount being paid.')

  const customerId = orders[0].customerId
  const now = new Date()
  // Lock order: customer before counter.
  if (tender === 'account_credit') await locks.customer(tx, customerId)
  const providerId = await manualProviderId(tx)
  const number = `P${await nextNumber(tx, 'payment', 100001)}`
  const location = orders[0].currentLocationId ?? orders[0].intakeLocationId
  const paidAt = actor?.session.data.defaultLocation?.id ?? location
  const payment = await tx.payment.create({ data: {
    number, providerId, tender, purpose: 'order', status: 'succeeded', amount, roundingAmount, currencyCode: settings.currencyCode, customerId, idempotencyKey: key,
    reference: cleanText(input.reference, 120), takenById: actor?.userId ?? null, locationId: paidAt, businessDate: await moneyDate(tx, settings, paidAt, now), capturedAt: now,
  } })
  if (tender === 'account_credit') await writeCredit(tx, { customerId, amount: -amount, kind: 'spend', key: `pay:${payment.id}`, paymentId: payment.id, orderId: orders.length === 1 ? orders[0].id : null, actorId: actor?.userId ?? null, note: `Orders ${orders.map((o) => o.ticketNumber).join(', ')}` })

  let left = amount
  const paid: TakenPayment['orders'] = []
  for (const order of orders) {
    const share = Math.min(Math.max(order.balanceAmount, 0), left)
    if (share <= 0) continue
    left -= share
    await tx.paymentAllocation.create({ data: { paymentId: payment.id, orderId: order.id, amount: share } })
    const totals = await recalcOrder(tx, order.id)
    await orderEvent(tx, { orderId: order.id, kind: 'payment', summary: `Paid ${fmtMoney(share, settings)} by ${TENDER_LABELS[tender]}${payment.reference ? ` (${payment.reference})` : ''}`, data: { paymentId: payment.id, amount: share, tender }, actorId: actor?.userId ?? null, actorKind: actor ? 'staff' : 'customer' })
    paid.push({ orderId: order.id, ticketNumber: order.ticketNumber, paidAmount: totals.paidAmount, balanceAmount: totals.balanceAmount, paymentStatus: totals.paymentStatus })
  }
  await tx.customer.update({ where: { id: customerId }, data: { lifetimeSpendAmount: { increment: amount } } })
  outbox.push({ kind: 'receipt', key: payment.id, customerId, orderId: paid.length === 1 ? paid[0].orderId : null, path: `/api/print/receipt/${payment.id}?token=${orders[0].publicToken ?? ''}`, linkLabel: 'Open your receipt', vars: { amount: fmtMoney(amount, settings), tender: TENDER_LABELS[tender], tickets: paid.map((p) => `order ${p.ticketNumber}`).join(', ') } })
  return { paymentId: payment.id, number, amount, tender, changeDueAmount: tender === 'cash' ? tendered - amount : 0, roundingAmount, replayed: false, orders: paid }
}

/** Counter payment: cash, check, the shop's own card terminal, bank transfer or the customer's prepaid credit. */
export async function recordPayment(prisma: PrismaClient, session: Session | undefined, input: PaymentInput) {
  const actor = requireStaff(session, 'canTakePayments')
  const key = requireKey(input.idempotencyKey)
  const orderIds = idList(input.orderIds)
  const outbox: Outbox = []
  // Store settings are read before the transaction opens: they are not what the locks protect, and every statement inside keeps the order locked for a round trip.
  const settings = await getSettings(guarded(prisma))
  const result = await transaction(prisma, async (tx) => {
    const orders = await payableOrders(tx, session, orderIds, `payment:${key}`)
    return takeCounterPayment(tx, actor, settings, orders, input, outbox)
  })
  await flush(prisma, outbox, settings)
  return result
}
