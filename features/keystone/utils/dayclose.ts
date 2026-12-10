import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { requireApproval } from './approvals'
import { CommandError, audit, businessDay, cleanText, dayToDate, getSettings, guarded, locks, moneyDate, requireKey, requireStaff, resolveLocation, transaction, wholeAmount, type Db, type Json } from './business'

/**
 * End of day (dossier 4.5). One `DayClose` per location and business date:
 * what the system expects by tender, the cash counted, the difference. A
 * closed day takes no more money (`moneyDate` books later money on the next
 * day); a manager can reopen it with a reason.
 */

const PAID = ['succeeded', 'partially_refunded', 'refunded']
const dayKey = (value: unknown, fallback: string) => { const s = cleanText(value, 10) || fallback; if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(dayToDate(s).getTime())) throw new CommandError('Choose a date.'); return s }

async function expectedFor(db: Db, locationId: string, date: Date) {
  const [payments, refunds, payouts, open] = await Promise.all([
    db.payment.groupBy({ by: ['tender', 'purpose'], where: { locationId, businessDate: date, status: { in: PAID } }, _sum: { amount: true, tipAmount: true }, _count: { _all: true } }),
    db.refund.groupBy({ by: ['method'], where: { locationId, businessDate: date, status: { in: ['succeeded', 'pending', 'unknown'] } }, _sum: { amount: true }, _count: { _all: true } }),
    db.drawerPayout.aggregate({ where: { locationId, businessDate: date }, _sum: { amount: true }, _count: { _all: true } }),
    db.payment.count({ where: { locationId, status: { in: ['pending', 'unknown'] }, tender: 'card_on_file' } }),
  ])
  const byTender: Record<string, { count: number; amount: number; tipAmount: number }> = {}
  let creditSoldAmount = 0
  for (const row of payments) {
    const t = (byTender[row.tender] ??= { count: 0, amount: 0, tipAmount: 0 })
    t.count += row._count._all; t.amount += row._sum.amount ?? 0; t.tipAmount += row._sum.tipAmount ?? 0
    if (row.purpose === 'credit_topup') creditSoldAmount += row._sum.amount ?? 0
  }
  const refundsByMethod: Record<string, { count: number; amount: number }> = {}
  for (const row of refunds) refundsByMethod[row.method] = { count: row._count._all, amount: row._sum.amount ?? 0 }
  const payoutsAmount = payouts._sum.amount ?? 0
  const cashInAmount = byTender.cash?.amount ?? 0
  const cashRefundedAmount = refundsByMethod.cash?.amount ?? 0
  // Prepaid credit spent is not new money; it is left out of the takings total.
  const takingsAmount = Object.entries(byTender).reduce((n, [tender, t]) => n + (tender === 'account_credit' ? 0 : t.amount), 0)
  const refundedAmount = Object.entries(refundsByMethod).reduce((n, [method, r]) => n + (method === 'credit' ? 0 : r.amount), 0)
  return { byTender, refundsByMethod, payoutsAmount, payoutCount: payouts._count._all, cashInAmount, cashRefundedAmount, expectedCashAmount: cashInAmount - cashRefundedAmount - payoutsAmount, takingsAmount, refundedAmount, creditSoldAmount, undecidedCardCharges: open }
}

export async function dayCloseSummary(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null; businessDate?: string | null } = {}) {
  requireStaff(session, 'canCloseDay', 'canViewReports')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const location = await resolveLocation(db, session, input.locationId)
  const day = dayKey(input.businessDate, businessDay(settings))
  const date = dayToDate(day)
  const [close, payouts] = await Promise.all([
    db.dayClose.findUnique({ where: { locationId_businessDate: { locationId: location.id, businessDate: date } }, include: { closedBy: { select: { name: true } }, reopenedBy: { select: { name: true } } } }),
    db.drawerPayout.findMany({ where: { locationId: location.id, businessDate: date }, orderBy: { at: 'asc' }, take: 200, select: { id: true, amount: true, reason: true, at: true, by: { select: { name: true } } } }),
  ])
  const closed = close?.status === 'closed'
  return {
    locationId: location.id, locationName: location.name, businessDate: day, currencyCode: settings.currencyCode, status: closed ? 'closed' : close ? 'reopened' : 'open',
    // A closed day shows the numbers it was closed with.
    expected: closed ? close.expected : await expectedFor(db, location.id, date),
    close: close ? { id: close.id, countedCashAmount: close.countedCashAmount, overShortAmount: close.overShortAmount, payoutsAmount: close.payoutsAmount, note: close.note, closedBy: close.closedBy?.name ?? null, closedAt: close.closedAt?.toISOString() ?? null, reopenedBy: close.reopenedBy?.name ?? null, reopenedAt: close.reopenedAt?.toISOString() ?? null, reopenReason: close.reopenReason } : null,
    payouts: payouts.map((p) => ({ id: p.id, amount: p.amount, reason: p.reason, at: p.at.toISOString(), by: p.by?.name ?? null })),
  }
}

export async function closeDay(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null; businessDate?: string | null; countedCashAmount: number; note?: string | null }) {
  const actor = requireStaff(session, 'canCloseDay')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const location = await resolveLocation(db, session, input.locationId)
  const today = businessDay(settings)
  const day = dayKey(input.businessDate, today)
  if (day > today) throw new CommandError('That day has not started yet.')
  const counted = wholeAmount(input.countedCashAmount, 'The cash counted')
  const date = dayToDate(day)
  return transaction(prisma, async (tx) => {
    await locks.day(tx, location.id, day)
    const existing = await tx.dayClose.findUnique({ where: { locationId_businessDate: { locationId: location.id, businessDate: date } } })
    if (existing?.status === 'closed') throw new CommandError('That day is already closed.')
    const expected = await expectedFor(tx, location.id, date)
    const data = { status: 'closed', expected: expected as unknown as Json, countedCashAmount: counted, overShortAmount: counted - expected.expectedCashAmount, payoutsAmount: expected.payoutsAmount, note: cleanText(input.note, 1000), closedById: actor.userId, closedAt: new Date() }
    const close = existing ? await tx.dayClose.update({ where: { id: existing.id }, data }) : await tx.dayClose.create({ data: { ...data, locationId: location.id, businessDate: date } })
    await audit(tx, { actorId: actor.userId, action: 'day_closed', subjectKind: 'DayClose', subjectId: close.id, after: { businessDate: day, countedCashAmount: counted, overShortAmount: close.overShortAmount } })
    return { dayCloseId: close.id, businessDate: day, status: 'closed', expectedCashAmount: expected.expectedCashAmount, countedCashAmount: counted, overShortAmount: close.overShortAmount, expected }
  })
}

export async function reopenDay(prisma: PrismaClient, session: Session | undefined, input: { dayCloseId: string; reason: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canCloseDay')
  const reason = cleanText(input.reason, 500)
  if (reason.length < 3) throw new CommandError('Say why the day is being reopened.')
  const seen = await guarded(prisma).dayClose.findUnique({ where: { id: cleanText(input.dayCloseId, 64) } })
  if (!seen) throw new CommandError('That day close was not found.')
  const day = seen.businessDate.toISOString().slice(0, 10)
  return transaction(prisma, async (tx) => {
    await locks.day(tx, seen.locationId, day)
    const close = await tx.dayClose.findUniqueOrThrow({ where: { id: seen.id } })
    if (close.status !== 'closed') throw new CommandError('That day is already open.')
    const approvedById = await requireApproval(tx, actor.session, input.approvalToken, { action: 'reopen_day', subjectKind: 'DayClose', subjectId: close.id, reason })
    await tx.dayClose.update({ where: { id: close.id }, data: { status: 'reopened', reopenedById: approvedById, reopenedAt: new Date(), reopenReason: reason } })
    await audit(tx, { actorId: actor.userId, action: 'day_reopened', subjectKind: 'DayClose', subjectId: close.id, before: { countedCashAmount: close.countedCashAmount, overShortAmount: close.overShortAmount }, after: { reason, approvedById } })
    return { dayCloseId: close.id, businessDate: day, status: 'reopened' }
  })
}

/** Cash taken out of the drawer (petty cash). Booked on the open business day; needs a manager. */
export async function recordDrawerPayout(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null; amount: number; reason: string; idempotencyKey: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canTakePayments', 'canCloseDay')
  const key = requireKey(input.idempotencyKey)
  const amount = wholeAmount(input.amount, 'The payout', { min: 1, max: 10_000_000 })
  const reason = cleanText(input.reason, 300)
  if (reason.length < 3) throw new CommandError('Say what the cash was for.')
  const db = guarded(prisma)
  const location = await resolveLocation(db, session, input.locationId)
  return transaction(prisma, async (tx) => {
    await locks.key(tx, `payout:${key}`)
    const prior = await tx.drawerPayout.findUnique({ where: { key } })
    if (prior) return { payoutId: prior.id, amount: prior.amount, businessDate: prior.businessDate.toISOString().slice(0, 10), replayed: true }
    const settings = await getSettings(tx)
    const date = await moneyDate(tx, settings, location.id)
    const approvedById = await requireApproval(tx, actor.session, input.approvalToken, { action: 'drawer_payout', subjectKind: 'Location', subjectId: location.id, amount, reason })
    const payout = await tx.drawerPayout.create({ data: { locationId: location.id, businessDate: date, amount, reason, byId: actor.userId, key } })
    await audit(tx, { actorId: actor.userId, action: 'drawer_payout', subjectKind: 'DrawerPayout', subjectId: payout.id, after: { amount, reason, approvedById } })
    return { payoutId: payout.id, amount, businessDate: date.toISOString().slice(0, 10), replayed: false }
  })
}
