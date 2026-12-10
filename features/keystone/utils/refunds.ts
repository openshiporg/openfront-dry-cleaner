import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { ProviderError, type RefundResult } from '../../integrations/payment'
import { requireApproval } from './approvals'
import { CommandError, audit, cleanText, getSettings, guarded, locks, moneyDate, orderEvent, requireKey, requireStaff, transaction, wholeAmount, type Json, type Tx } from './business'
import { STRIPE_CODE, adapterFor } from './cards'
import { writeCredit } from './ledger'
import { fmtMoney } from './notify'
import { recalcOrder } from './pricing'

/**
 * Refunds (dossier 3.5). The refund row is written first and takes its amount
 * out of the payment in the same transaction, so two refunds can never both
 * fit into the same money. Only then is the card processor called. A plain
 * refusal puts the amount back; no answer leaves the refund `unknown`, to be
 * looked up at the processor by our refund id, never sent a second time.
 */

const REFUNDABLE = ['succeeded', 'partially_refunded']
const OPEN = ['pending', 'unknown']
const METHOD_LABELS: Record<string, string> = { provider: 'to the card', cash: 'in cash', check: 'by check', card_external: 'on the card terminal', bank_transfer: 'by bank transfer', credit: 'as account credit' }
type Share = { orderId: string; amount: number }

export type RefundInput = { paymentId: string; amount: number; reason: string; method?: string | null; orderId?: string | null; claimId?: string | null; idempotencyKey: string; approvalToken?: string | null }

const result = async (tx: Tx | ReturnType<typeof guarded>, refundId: string, replayed: boolean) => {
  const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: { select: { id: true, number: true, status: true, amount: true, refundedAmount: true } } } })
  return { refundId: r.id, status: r.status, amount: r.amount, method: r.method, reason: r.reason, failureMessage: r.failureMessage, paymentId: r.payment.id, paymentNumber: r.payment.number, paymentStatus: r.payment.status, refundableAmount: r.payment.amount - r.payment.refundedAmount, orders: (Array.isArray(r.allocations) ? r.allocations : []) as unknown as Share[], replayed }
}

/** How the money may go back, given how it came in. */
function methodsFor(tender: string, hasCustomer: boolean) {
  const own = tender === 'card_online' || tender === 'card_on_file' ? ['provider'] : tender === 'account_credit' ? [] : [...new Set([tender, 'cash'])]
  return [...own, ...(hasCustomer ? ['credit'] : [])]
}

async function paymentState(tx: Tx, paymentId: string) {
  const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { amount: true, refundedAmount: true } })
  await tx.payment.update({ where: { id: paymentId }, data: { status: p.refundedAmount <= 0 ? 'succeeded' : p.refundedAmount >= p.amount ? 'refunded' : 'partially_refunded' } })
}

export async function refundPayment(prisma: PrismaClient, session: Session | undefined, input: RefundInput) {
  const actor = requireStaff(session, 'canTakePayments')
  const key = requireKey(input.idempotencyKey)
  const amount = wholeAmount(input.amount, 'The refund', { min: 1 })
  const reason = cleanText(input.reason, 500)
  if (reason.length < 3) throw new CommandError('Say why the money is going back.')
  const paymentId = cleanText(input.paymentId, 64)
  const seen = await guarded(prisma).payment.findUnique({ where: { id: paymentId }, include: { allocations: { select: { orderId: true } } } })
  if (!seen) throw new CommandError('That payment was not found.')

  const reserved = await transaction(prisma, async (tx) => {
    await locks.key(tx, `refund:${key}`)
    const prior = await tx.refund.findUnique({ where: { idempotencyKey: key }, select: { id: true } })
    if (prior) return { id: prior.id, send: false, replayed: true }
    await locks.orders(tx, seen.allocations.map((a) => a.orderId))
    if (seen.customerId) await locks.customer(tx, seen.customerId)
    await locks.payment(tx, seen.id)
    const p = await tx.payment.findUniqueOrThrow({ where: { id: seen.id }, include: { allocations: { include: { order: { select: { id: true, ticketNumber: true, invoiceId: true } } }, orderBy: { createdAt: 'asc' } } } })
    const settings = await getSettings(tx)
    if (!REFUNDABLE.includes(p.status)) throw new CommandError(p.status === 'refunded' ? 'This payment is already fully refunded.' : 'Only a payment that went through can be refunded.')
    const left = p.amount - p.refundedAmount
    if (amount > left) throw new CommandError(`Only ${fmtMoney(left, settings)} of this payment is left to refund.`)
    const allowed = methodsFor(p.tender, Boolean(p.customerId))
    const method = cleanText(input.method, 30) || allowed[0]
    if (!allowed.includes(method)) throw new CommandError(`This payment can be refunded ${allowed.map((m) => METHOD_LABELS[m]).join(' or ')}.`)
    const approvedById = await requireApproval(tx, actor.session, input.approvalToken, { action: 'refund', subjectKind: 'Payment', subjectId: p.id, amount, reason })

    // Which orders the money comes off: the one named, else in the order they were paid. What is left over is tip.
    const shares: Share[] = []
    let rest = amount
    const only = cleanText(input.orderId, 64)
    if (only && !p.allocations.some((a) => a.orderId === only)) throw new CommandError('That order was not paid with this payment.')
    for (const a of p.allocations) {
      if (only && a.orderId !== only) continue
      const take = Math.min(a.amount - a.refundedAmount, rest)
      if (take <= 0) continue
      rest -= take
      shares.push({ orderId: a.orderId, amount: take })
      await tx.paymentAllocation.update({ where: { id: a.id }, data: { refundedAmount: { increment: take } } })
    }
    const tipLeft = p.tipAmount + p.allocations.reduce((n, a) => n + a.amount, 0) === p.amount ? p.tipAmount : 0
    if (p.purpose === 'order' && rest > (only ? 0 : tipLeft)) throw new CommandError(only ? 'That is more than this payment put on that order.' : 'That is more than this payment has left on its orders.')
    if (p.purpose === 'invoice') throw new CommandError('Refund an invoice payment from the invoice.')

    const now = new Date()
    const at = actor.session.data.defaultLocation?.id ?? p.locationId
    const instant = method !== 'provider'
    const refund = await tx.refund.create({ data: { paymentId: p.id, amount, reason, method, status: instant ? 'succeeded' : 'pending', idempotencyKey: key, allocations: shares as unknown as Json, approvedById, requestedById: actor.userId, claimId: cleanText(input.claimId, 64) || null, locationId: at, businessDate: await moneyDate(tx, settings, at, now) } })
    await tx.payment.update({ where: { id: p.id }, data: { refundedAmount: { increment: amount } } })
    await paymentState(tx, p.id)
    if (p.customerId) await tx.customer.update({ where: { id: p.customerId }, data: { lifetimeSpendAmount: { decrement: amount } } })
    // Credit that was bought with this payment goes back out with it (its bonus in proportion); refused when it was already spent.
    if (p.purpose === 'credit_topup' && p.customerId) {
      if (method === 'credit') throw new CommandError('Credit that was bought cannot be refunded as credit.')
      const bonus = Math.floor((p.bonusAmount * amount) / p.amount)
      await writeCredit(tx, { customerId: p.customerId, amount: -(amount + bonus), kind: 'refund', key: `refund-topup:${refund.id}`, paymentId: p.id, actorId: actor.userId, note: `Refund of payment ${p.number}: ${reason}`.slice(0, 300) })
    }
    if (method === 'credit' && p.customerId) await writeCredit(tx, { customerId: p.customerId, amount, kind: 'refund', key: `refund:${refund.id}`, paymentId: p.id, orderId: shares.length === 1 ? shares[0].orderId : null, actorId: actor.userId, note: `Refund of payment ${p.number}: ${reason}`.slice(0, 300) })
    for (const s of shares) {
      await recalcOrder(tx, s.orderId)
      await orderEvent(tx, { orderId: s.orderId, kind: 'refund', summary: `Refund of ${fmtMoney(s.amount, settings)} ${METHOD_LABELS[method]}${instant ? '' : ' started'}: ${reason}`.slice(0, 300), data: { refundId: refund.id, paymentId: p.id, amount: s.amount, method }, actorId: actor.userId })
    }
    await audit(tx, { actorId: actor.userId, action: 'refund', subjectKind: 'Payment', subjectId: p.id, after: { refundId: refund.id, amount, method, reason, approvedById } })
    return { id: refund.id, send: !instant, replayed: false }
  })

  if (reserved.send) await sendRefund(prisma, reserved.id)
  return result(guarded(prisma), reserved.id, reserved.replayed)
}

async function sendRefund(prisma: PrismaClient, refundId: string) {
  const db = guarded(prisma)
  const r = await db.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: { select: { providerPaymentId: true, providerSessionId: true } } } })
  if (r.status !== 'pending' || r.method !== 'provider') return
  try {
    const adapter = await adapterFor(db, STRIPE_CODE, 'refundPaymentFunction')
    await finishRefund(prisma, r.id, await adapter.refundPaymentFunction({ paymentId: r.payment.providerPaymentId || undefined, sessionId: r.payment.providerSessionId || undefined, amount: r.amount, refundKey: r.id }))
  } catch (error) {
    if ((error instanceof ProviderError && error.definite) || error instanceof CommandError) return finishRefund(prisma, r.id, { status: 'failed', id: '', failureMessage: error.message })
    await db.refund.updateMany({ where: { id: r.id, status: 'pending' }, data: { status: 'unknown', failureMessage: 'The card processor did not answer. Checking before anything else is sent.' } })
    console.error('[dry-cleaner] refund outcome unknown', r.id, error instanceof Error ? error.message : 'unknown')
  }
}

/** Records the processor's answer about one card refund. A failed refund puts its amount back on the payment and its orders. */
async function finishRefund(prisma: PrismaClient, refundId: string, answer: RefundResult) {
  const seen = await guarded(prisma).refund.findUnique({ where: { id: refundId }, include: { payment: { select: { id: true, customerId: true, purpose: true, allocations: { select: { orderId: true } } } } } })
  if (!seen || !OPEN.includes(seen.status)) return
  if (answer.status === 'not_found') {
    if (Date.now() - seen.updatedAt.getTime() < 120_000) return
    answer = { status: 'failed', id: '', failureMessage: 'The refund did not reach the card processor. No money went back.' }
  }
  if (answer.status === 'pending') {
    // On its way at the processor; ours stays open until it says succeeded or failed.
    if (answer.id && !seen.providerRefundId) await guarded(prisma).refund.updateMany({ where: { id: seen.id, status: { in: OPEN } }, data: { providerRefundId: answer.id } })
    return
  }
  await transaction(prisma, async (tx) => {
    await locks.orders(tx, seen.payment.allocations.map((a) => a.orderId))
    if (seen.payment.customerId) await locks.customer(tx, seen.payment.customerId)
    await locks.payment(tx, seen.payment.id)
    const r = await tx.refund.findUniqueOrThrow({ where: { id: seen.id } })
    if (!OPEN.includes(r.status)) return
    const settings = await getSettings(tx)
    const shares = (Array.isArray(r.allocations) ? r.allocations : []) as unknown as Share[]
    if (answer.status === 'succeeded') {
      await tx.refund.update({ where: { id: r.id }, data: { status: 'succeeded', providerRefundId: answer.id || r.providerRefundId, failureMessage: '' } })
      for (const s of shares) await orderEvent(tx, { orderId: s.orderId, kind: 'refund', summary: `Refund of ${fmtMoney(s.amount, settings)} to the card went through`, data: { refundId: r.id }, actorKind: 'system' })
      return
    }
    await tx.refund.update({ where: { id: r.id }, data: { status: 'failed', providerRefundId: answer.id || r.providerRefundId, failureMessage: answer.failureMessage.slice(0, 300) || 'The card processor refused the refund.' } })
    await tx.payment.update({ where: { id: r.paymentId }, data: { refundedAmount: { decrement: r.amount } } })
    await paymentState(tx, r.paymentId)
    if (seen.payment.customerId) await tx.customer.update({ where: { id: seen.payment.customerId }, data: { lifetimeSpendAmount: { increment: r.amount } } })
    if (seen.payment.purpose === 'credit_topup' && seen.payment.customerId) {
      const taken = await tx.creditEntry.findUnique({ where: { key: `refund-topup:${r.id}` } })
      if (taken) await writeCredit(tx, { customerId: seen.payment.customerId, amount: -taken.amount, kind: 'refund', key: `refund-topup-back:${r.id}`, paymentId: r.paymentId, note: 'The refund did not go through; credit put back' })
    }
    for (const s of shares) {
      await tx.paymentAllocation.update({ where: { paymentId_orderId: { paymentId: r.paymentId, orderId: s.orderId } }, data: { refundedAmount: { decrement: s.amount } } })
      await recalcOrder(tx, s.orderId)
      await orderEvent(tx, { orderId: s.orderId, kind: 'refund', summary: `Refund of ${fmtMoney(s.amount, settings)} to the card did not go through. Nothing was refunded`, data: { refundId: r.id }, actorKind: 'system' })
    }
  })
}

/** Looks undecided card refunds of one payment up at the processor (by our refund id). Never sends a refund. */
export async function settleRefundsOf(prisma: PrismaClient, paymentId: string) {
  const db = guarded(prisma)
  const open = await db.refund.findMany({ where: { paymentId, method: 'provider', status: { in: OPEN } }, include: { payment: { select: { providerPaymentId: true, providerSessionId: true } } }, take: 20 })
  for (const r of open) {
    // A refund just created is still being sent by its own request.
    if (r.status === 'pending' && !r.providerRefundId && Date.now() - r.createdAt.getTime() < 60_000) continue
    try {
      const adapter = await adapterFor(db, STRIPE_CODE, 'refundPaymentFunction')
      await finishRefund(prisma, r.id, await adapter.refundPaymentFunction({ paymentId: r.payment.providerPaymentId || undefined, sessionId: r.payment.providerSessionId || undefined, amount: r.amount, refundKey: r.id, lookupOnly: true }))
    } catch (error) {
      if (!(error instanceof ProviderError) && !(error instanceof CommandError)) throw error
    }
  }
}

/** Staff: "check this refund with the processor". */
export async function settleRefund(prisma: PrismaClient, session: Session | undefined, input: { refundId: string }) {
  requireStaff(session, 'canTakePayments')
  const r = await guarded(prisma).refund.findUnique({ where: { id: cleanText(input.refundId, 64) }, select: { id: true, paymentId: true } })
  if (!r) throw new CommandError('That refund was not found.')
  await settleRefundsOf(prisma, r.paymentId)
  return result(guarded(prisma), r.id, false)
}
