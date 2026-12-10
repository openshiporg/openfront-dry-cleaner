import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { requireApproval } from './approvals'
import { CommandError, audit, cleanText, getSettings, guarded, locks, moneyDate, nextNumber, requireKey, requireStaff, resolveLocation, transaction, wholeAmount, type Db } from './business'
import { cardCustomer } from './cards'
import { creditBalance, writeCredit } from './ledger'
import { fmtMoney, flush, type Outbox } from './notify'
import { COUNTER_TENDERS, MANUAL_PROVIDER, TENDER_LABELS } from './payments'
import { openCreditCheckout } from './settlement'

/** Prepaid credit (dossier 4.2, D15): an append-only ledger per customer. Every entry has a cause: a payment, an order, a claim or a reason a manager typed. */

const ADJUST_KINDS = ['goodwill', 'referral', 'adjustment'] as const

async function ledger(db: Db, customerId: string, take = 50) {
  const [sum, entries] = await Promise.all([
    db.creditEntry.aggregate({ where: { customerId }, _sum: { amount: true } }),
    db.creditEntry.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, take, select: { id: true, amount: true, kind: true, note: true, balanceAfterAmount: true, createdAt: true, order: { select: { id: true, ticketNumber: true } }, payment: { select: { id: true, number: true } } } }),
  ])
  return { balanceAmount: sum._sum.amount ?? 0, entries: entries.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })) }
}

export async function customerCredit(prisma: PrismaClient, session: Session | undefined, input: { customerId: string }) {
  requireStaff(session, 'canTakePayments', 'canManageCustomers')
  const settings = await getSettings(guarded(prisma))
  return { ...(await ledger(guarded(prisma), cleanText(input.customerId, 64))), currencyCode: settings.currencyCode, bonusPct: settings.creditBonusPct }
}

export async function myCredit(prisma: PrismaClient, session: Session | undefined) {
  const db = guarded(prisma)
  const { customer } = await cardCustomer(db, session)
  const settings = await getSettings(db)
  return { ...(await ledger(db, customer.id)), currencyCode: settings.currencyCode, bonusPct: settings.creditBonusPct }
}

/** A manager gives or takes credit, with a typed reason. */
export async function adjustCredit(prisma: PrismaClient, session: Session | undefined, input: { customerId: string; amount: number; kind?: string | null; reason: string; idempotencyKey: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canTakePayments', 'canManageCustomers')
  const key = requireKey(input.idempotencyKey)
  const amount = Number(input.amount)
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 10_000_000) throw new CommandError('Enter a credit amount.')
  const kind = (cleanText(input.kind, 20) || 'adjustment') as (typeof ADJUST_KINDS)[number]
  if (!ADJUST_KINDS.includes(kind)) throw new CommandError('Choose goodwill, referral or adjustment.')
  const reason = cleanText(input.reason, 300)
  if (reason.length < 3) throw new CommandError('Say why the credit is changing.')
  const customerId = cleanText(input.customerId, 64)
  return transaction(prisma, async (tx) => {
    await locks.key(tx, `credit:${key}`)
    await locks.customer(tx, customerId)
    if (!(await tx.customer.findUnique({ where: { id: customerId }, select: { id: true } }))) throw new CommandError('That customer was not found.')
    const prior = await tx.creditEntry.findUnique({ where: { key: `adjust:${key}` } })
    if (prior) return { entryId: prior.id, amount: prior.amount, balanceAmount: await creditBalance(tx, customerId), replayed: true }
    const approvedById = await requireApproval(tx, actor.session, input.approvalToken, { action: 'credit_adjust', subjectKind: 'Customer', subjectId: customerId, amount, reason })
    const { entry } = await writeCredit(tx, { customerId, amount, kind, key: `adjust:${key}`, note: reason, actorId: actor.userId })
    await audit(tx, { actorId: actor.userId, action: 'credit_adjust', subjectKind: 'Customer', subjectId: customerId, after: { entryId: entry.id, amount, kind, reason, approvedById } })
    return { entryId: entry.id, amount, balanceAmount: entry.balanceAfterAmount, replayed: false }
  })
}

/** Counter sells prepaid credit: money in the shop is credit at once; a card goes through the pay page and becomes credit when the processor confirms it. */
export async function sellCredit(prisma: PrismaClient, session: Session | undefined, input: { customerId: string; amount: number; tender: string; reference?: string | null; idempotencyKey: string }) {
  const actor = requireStaff(session, 'canTakePayments')
  const key = requireKey(input.idempotencyKey)
  const amount = wholeAmount(input.amount, 'The amount', { min: 100, max: 1_000_000 })
  const tender = cleanText(input.tender, 30)
  const customerId = cleanText(input.customerId, 64)
  const db = guarded(prisma)
  const customer = await db.customer.findUnique({ where: { id: customerId }, select: { id: true, isActive: true } })
  if (!customer?.isActive) throw new CommandError('That customer was not found.')
  if (tender === 'card_online') {
    const back = `/dashboard/platform/customers/${customer.id}`
    const page = await openCreditCheckout(prisma, { customerId, amount, takenById: actor.userId, successPath: `${back}?paid={CHECKOUT_SESSION_ID}`, cancelPath: back })
    return { ...page, status: 'pending', tender, bonusAmount: 0, balanceAmount: null as number | null, replayed: false }
  }
  if (tender === 'account_credit' || !(COUNTER_TENDERS as readonly string[]).includes(tender)) throw new CommandError('Choose how the customer is paying.')
  const location = await resolveLocation(db, session)
  const outbox: Outbox = []
  const sold = await transaction(prisma, async (tx) => {
    await locks.key(tx, `payment:${key}`)
    await locks.customer(tx, customerId)
    const prior = await tx.payment.findUnique({ where: { idempotencyKey: key } })
    if (prior) return { paymentId: prior.id, number: prior.number, amount: prior.amount, url: null as string | null, status: prior.status, tender: prior.tender, bonusAmount: prior.bonusAmount, balanceAmount: await creditBalance(tx, customerId) as number | null, replayed: true }
    const settings = await getSettings(tx)
    const accepted = Array.isArray(settings.acceptedTenders) ? (settings.acceptedTenders as string[]) : []
    if (!accepted.includes(tender)) throw new CommandError(`This store does not accept ${TENDER_LABELS[tender as keyof typeof TENDER_LABELS]}. Change it in Settings, Payments.`)
    const bonus = Math.floor((amount * settings.creditBonusPct) / 100)
    const provider = await tx.paymentProvider.findUnique({ where: { code: MANUAL_PROVIDER }, select: { id: true } })
    const now = new Date()
    const payment = await tx.payment.create({ data: { number: `P${await nextNumber(tx, 'payment', 100001)}`, providerId: provider?.id ?? null, tender, purpose: 'credit_topup', status: 'succeeded', amount, bonusAmount: bonus, currencyCode: settings.currencyCode, customerId, idempotencyKey: key, reference: cleanText(input.reference, 120), takenById: actor.userId, locationId: location.id, businessDate: await moneyDate(tx, settings, location.id, now), capturedAt: now } })
    await writeCredit(tx, { customerId, amount, kind: 'topup', key: `topup:${payment.id}`, paymentId: payment.id, actorId: actor.userId, note: `Bought with payment ${payment.number}` })
    const last = bonus > 0 ? await writeCredit(tx, { customerId, amount: bonus, kind: 'bonus', key: `bonus:${payment.id}`, paymentId: payment.id, actorId: actor.userId, note: `Bonus with payment ${payment.number}` }) : null
    await tx.customer.update({ where: { id: customerId }, data: { lifetimeSpendAmount: { increment: amount } } })
    outbox.push({ kind: 'receipt', key: payment.id, customerId, vars: { amount: fmtMoney(amount, settings), tender: TENDER_LABELS[tender as keyof typeof TENDER_LABELS], tickets: 'account credit' } })
    return { paymentId: payment.id, number: payment.number, amount, url: null as string | null, status: 'succeeded', tender, bonusAmount: bonus, balanceAmount: (last ? last.entry.balanceAfterAmount : await creditBalance(tx, customerId)) as number | null, replayed: false }
  })
  await flush(prisma, outbox)
  return sold
}
