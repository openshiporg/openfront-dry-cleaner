import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { requireApproval } from './approvals'
import { CommandError, audit, isManager, cleanText, getSettings, guarded, idList, locks, moveOrder, orderEvent, requireStaff, transaction, wholeNumber } from './business'
import { flush, fmtDate, fmtMoney, type Outbox } from './notify'
import { orderScope } from './views'

/**
 * Unclaimed orders (dossier 4.5, D18). The software sends reminders on a
 * schedule and moves a long-waiting order to `unclaimed`; it never disposes of
 * anything by itself. A manager disposes of an order, with the written notice
 * already sent, after the waiting period set in Settings, and the system writes
 * down what was done and when. Whether that is lawful where the shop is stays
 * the shop's responsibility.
 */

const DAY = 86_400_000
const RULES_FIRST = 'Confirm your unclaimed garment rules in settings first.'
const NOTICE_METHODS = ['text_and_email', 'letter', 'in_person', 'other']

/** The merchant's own rules for uncollected garments are confirmed by a manager, with who and when. A default or an edit is never a confirmation. */
export const rulesConfirmed = (s: { disposalConfirmedAt: Date | null }) => s.disposalConfirmedAt != null

/** Staff: the rules as they stand and whether a manager has confirmed them. */
export async function disposalRules(prisma: PrismaClient, session: Session | undefined) {
  requireStaff(session, 'canManageOrders', 'canManageIssues', 'canManageSettings')
  const db = guarded(prisma)
  const s = await getSettings(db)
  const who = s.disposalConfirmedById ? await db.user.findUnique({ where: { id: s.disposalConfirmedById }, select: { name: true } }) : null
  return rulesCard(s, who?.name ?? '')
}
const rulesCard = (s: Awaited<ReturnType<typeof getSettings>>, confirmedByName: string) => ({
  waitingDays: s.disposalWaitingDays, noticeMethod: s.disposalNoticeMethod, stateOrRegionNote: s.disposalRegionNote, confirmed: rulesConfirmed(s), confirmedAt: s.disposalConfirmedAt?.toISOString() ?? null,
  confirmedByUserId: s.disposalConfirmedById, confirmedByName, noticeText: s.unclaimedNoticeText,
  message: rulesConfirmed(s) ? '' : RULES_FIRST,
})

/**
 * A manager sets the rules for uncollected garments and confirms them. Every call is a fresh confirmation by that
 * manager, now. Until it is done no final notice goes out and nothing can be disposed of.
 */
export async function confirmDisposalRules(prisma: PrismaClient, session: Session | undefined, input: { waitingDays: number; noticeMethod: string; stateOrRegionNote?: string | null }) {
  const actor = requireStaff(session, 'canManageSettings', 'canManageOrders')
  if (!isManager(session)) throw new CommandError('A manager confirms the rules for uncollected garments.')
  const waitingDays = wholeNumber(input.waitingDays, 'The waiting period', 1, 3650)
  const noticeMethod = cleanText(input.noticeMethod, 30)
  if (!NOTICE_METHODS.includes(noticeMethod)) throw new CommandError('Choose how the customer is written to.')
  const note = cleanText(input.stateOrRegionNote, 2000)
  return transaction(prisma, async (tx) => {
    const before = await getSettings(tx)
    const now = new Date()
    const saved = await tx.storeSettings.update({ where: { id: 1 }, data: { disposalWaitingDays: waitingDays, disposalNoticeMethod: noticeMethod, disposalRegionNote: note, disposalConfirmedAt: now, disposalConfirmedById: actor.userId, unclaimedAfterDays: waitingDays } })
    await audit(tx, { actorId: actor.userId, action: 'disposal_rules_confirmed', subjectKind: 'StoreSettings', subjectId: '1', before: { waitingDays: before.disposalWaitingDays, noticeMethod: before.disposalNoticeMethod, confirmedAt: before.disposalConfirmedAt }, after: { waitingDays, noticeMethod, note, confirmedAt: now.toISOString() } })
    return rulesCard(saved, String(session!.data.name ?? ''))
  })
}
const DISPOSITIONS = ['donated', 'discarded', 'sold']

const reminderDays = (value: unknown) => (Array.isArray(value) ? value : []).map(Number).filter((d) => Number.isInteger(d) && d > 0).sort((a, b) => a - b)
const daysSince = (at: Date | null, now = Date.now()) => (at ? Math.max(0, Math.floor((now - at.getTime()) / DAY)) : 0)

/** P18: ready and unclaimed orders by days since ready, with reminders sent and whether the final notice went. */
export async function agingReport(prisma: PrismaClient, session: Session | undefined, input: { locationId?: string | null; minDays?: number | null } = {}) {
  requireStaff(session, 'canManageOrders', 'canManageIssues', 'canViewReports')
  const db = guarded(prisma)
  const [settings, rows] = await Promise.all([
    getSettings(db),
    db.order.findMany({
      where: { AND: [{ status: { in: ['ready', 'unclaimed'] } }, orderScope(session), ...(input.locationId ? [{ OR: [{ intakeLocationId: cleanText(input.locationId, 64) }, { currentLocationId: cleanText(input.locationId, 64) }] }] : [])] },
      select: { id: true, ticketNumber: true, status: true, readyAt: true, rackLabel: true, balanceAmount: true, totalAmount: true, pickupRemindersSent: true, noticeSentAt: true, disposition: true, postedToAccountAt: true, pieceCount: true, customer: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      orderBy: { readyAt: 'asc' }, take: 1000,
    }),
  ])
  const now = Date.now()
  const min = Math.max(Number(input.minDays) || 0, 0)
  const orders = rows.map((o) => ({ orderId: o.id, ticketNumber: o.ticketNumber, status: o.status, customerId: o.customer.id, customerName: `${o.customer.firstName} ${o.customer.lastName}`.trim(), phone: o.customer.phone, pieceCount: o.pieceCount,
    readyAt: o.readyAt?.toISOString() ?? null, daysReady: daysSince(o.readyAt, now), rackLabel: o.rackLabel, totalAmount: o.totalAmount, balanceAmount: o.postedToAccountAt ? 0 : o.balanceAmount, remindersSent: o.pickupRemindersSent, noticeSentAt: o.noticeSentAt?.toISOString() ?? null,
    canDispose: rulesConfirmed(settings) && o.noticeSentAt != null && daysSince(o.readyAt, now) >= settings.disposalWaitingDays && o.status !== 'completed' })).filter((o) => o.daysReady >= min)
  const bucket = (from: number, to: number) => orders.filter((o) => o.daysReady >= from && o.daysReady <= to).length
  return { rulesConfirmed: rulesConfirmed(settings), rulesMessage: rulesConfirmed(settings) ? '' : RULES_FIRST, disposalWaitingDays: settings.disposalWaitingDays, unclaimedAfterDays: settings.unclaimedAfterDays, reminderDays: reminderDays(settings.pickupReminderDays), notice: settings.unclaimedNoticeText, buckets: { under30: bucket(0, 29), d30to59: bucket(30, 59), d60to89: bucket(60, 89), d90plus: bucket(90, 100_000) }, orders }
}

type Notice = { orderId: string; ticketNumber: string; sent: boolean }

/** The final written notice. Sent once per order; a second press changes nothing. */
export async function sendUnclaimedNotice(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[] }) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageIssues')
  const ids = idList(input.orderIds, 'Choose at least one order.', 200)
  const settings = await getSettings(guarded(prisma))
  if (!rulesConfirmed(settings)) throw new CommandError(RULES_FIRST)
  const outbox: Outbox = []
  const notices = await transaction(prisma, async (tx) => {
    await locks.orders(tx, ids)
    const orders = await tx.order.findMany({ where: { id: { in: ids }, AND: [orderScope(session)] }, select: { id: true, ticketNumber: true, status: true, readyAt: true, noticeSentAt: true, customerId: true, publicToken: true } })
    if (orders.length !== ids.length) throw new CommandError('One of those orders was not found.')
    const out: Notice[] = []
    for (const o of orders) {
      if (!['ready', 'unclaimed'].includes(o.status)) throw new CommandError(`Order ${o.ticketNumber} is not waiting to be collected.`)
      if (o.noticeSentAt) { out.push({ orderId: o.id, ticketNumber: o.ticketNumber, sent: false }); continue }
      await tx.order.update({ where: { id: o.id }, data: { noticeSentAt: new Date() } })
      await orderEvent(tx, { orderId: o.id, kind: 'notify', summary: 'Final notice about an uncollected order sent', actorId: actor.userId })
      outbox.push({ kind: 'unclaimed_notice', key: o.id, customerId: o.customerId, orderId: o.id, path: o.publicToken ? `/track/${o.publicToken}` : undefined, linkLabel: 'See your order', vars: { ticket: o.ticketNumber, readyDate: o.readyAt ? fmtDate(o.readyAt, settings) : '', notice: settings.unclaimedNoticeText } })
      out.push({ orderId: o.id, ticketNumber: o.ticketNumber, sent: true })
    }
    return out
  })
  await flush(prisma, outbox, settings)
  return { notices }
}

/** A manager records what was done with an order nobody collected. Never done by a job. */
export async function disposeUnclaimedOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; disposition: string; note?: string | null; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageIssues')
  const disposition = cleanText(input.disposition, 20)
  if (!DISPOSITIONS.includes(disposition)) throw new CommandError('Choose what was done: donated, discarded or sold.')
  const note = cleanText(input.note, 300)
  return transaction(prisma, async (tx) => {
    const id = cleanText(input.orderId, 64)
    await locks.order(tx, id)
    const order = await tx.order.findFirst({ where: { id, AND: [orderScope(session)] } })
    if (!order) throw new CommandError('That order was not found.')
    if (order.status === 'disposed') return { orderId: id, status: 'disposed', disposition: order.disposition, replayed: true }
    if (!['ready', 'unclaimed'].includes(order.status)) throw new CommandError('Only an order waiting to be collected can be disposed of.')
    const settings = await getSettings(tx)
    if (!rulesConfirmed(settings)) throw new CommandError(RULES_FIRST)
    if (!order.noticeSentAt) throw new CommandError('Send the final notice first. An order is disposed of only after the customer has been written to.')
    if (daysSince(order.readyAt) < settings.disposalWaitingDays) throw new CommandError(`This order has waited ${daysSince(order.readyAt)} days. The waiting period you confirmed is ${settings.disposalWaitingDays}.`)
    await requireApproval(tx, actor.session, input.approvalToken, { action: 'dispose_unclaimed', subjectKind: 'Order', subjectId: id, amount: order.totalAmount, reason: `${disposition}${note ? `: ${note}` : ''}` })
    await moveOrder(tx, order, 'disposed', { summary: `Uncollected after ${daysSince(order.readyAt)} days: ${disposition}${note ? `. ${note}` : ''}`.slice(0, 300), actorId: actor.userId }, { disposition, rackLabel: '' })
    await tx.garment.updateMany({ where: { orderId: id, stage: { notIn: ['released', 'cancelled'] } }, data: { stage: 'cancelled' } })
    await audit(tx, { actorId: actor.userId, action: 'unclaimed_disposed', subjectKind: 'Order', subjectId: id, after: { disposition, note, daysReady: daysSince(order.readyAt), noticeSentAt: order.noticeSentAt } })
    return { orderId: id, status: 'disposed', disposition, replayed: false }
  })
}

/**
 * The job: reminders on the days the store set (`pickupReminderDays`), and
 * `ready` to `unclaimed` after the waiting period. Each reminder is counted on
 * the order before it is sent and keyed by order and number, so a run in the
 * middle of another, or a repeat, cannot send the same one twice.
 */
export async function runUnclaimedJob(prisma: PrismaClient) {
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const days = reminderDays(settings.pickupReminderDays)
  const now = Date.now()
  const orders = await db.order.findMany({ where: { status: { in: ['ready', 'unclaimed'] }, readyAt: { lt: new Date(now - (days[0] ?? settings.unclaimedAfterDays) * DAY) } }, select: { id: true, ticketNumber: true, status: true, readyAt: true, pickupRemindersSent: true, balanceAmount: true, postedToAccountAt: true, customerId: true, publicToken: true }, orderBy: { readyAt: 'asc' }, take: 500 })
  let reminded = 0, moved = 0
  for (const o of orders) {
    const age = daysSince(o.readyAt, now)
    const due = days.filter((d) => d <= age).length
    const outbox: Outbox = []
    await transaction(prisma, async (tx) => {
      await locks.order(tx, o.id)
      const fresh = await tx.order.findUnique({ where: { id: o.id }, select: { id: true, status: true, pickupRemindersSent: true } })
      if (!fresh || !['ready', 'unclaimed'].includes(fresh.status)) return
      if (fresh.pickupRemindersSent < due) {
        await tx.order.update({ where: { id: o.id }, data: { pickupRemindersSent: due } })
        const owes = o.balanceAmount > 0 && !o.postedToAccountAt
        outbox.push({ kind: 'pickup_reminder', key: `${o.id}:${due}`, customerId: o.customerId, orderId: o.id, path: o.publicToken ? `/track/${o.publicToken}` : undefined, linkLabel: 'See your order',
          vars: { ticket: o.ticketNumber, readyDate: o.readyAt ? fmtDate(o.readyAt, settings) : '', due: owes ? `Total due ${fmtMoney(o.balanceAmount, settings)}.` : '', notice: settings.unclaimedNoticeText } })
        reminded++
      }
      if (fresh.status === 'ready' && age >= settings.unclaimedAfterDays) {
        await moveOrder(tx, fresh, 'unclaimed', { summary: `Not collected after ${age} days`, actorKind: 'system' })
        moved++
      }
    })
    await flush(prisma, outbox, settings)
  }
  return { checked: orders.length, reminded, movedToUnclaimed: moved }
}
