import type { Order, PrismaClient, StoreSettings } from '@prisma/client'

import type { Session } from '../access'
import { requireApproval } from './approvals'
import { CommandError, cleanText, getSettings, idList, locks, moveOrder, orderEvent, requireStaff, transaction, wholeNumber, type Actor, type Tx } from './business'
import { fmtMoney, flush, type Outbox } from './notify'
import { assertAtOrderLocation } from './orders'
import { payableOrders, takeCounterPayment, type PaymentInput, type TakenPayment } from './payments'
import { recalcOrder } from './pricing'
import { autoChargeReady } from './settlement'

/** Stages that count as "this piece is done and with its order". */
export const DONE_STAGES = ['assembled', 'racked', 'to_store', 'at_store']
/** Pieces that are not coming back with the order. */
export const ABSENT = ['cancelled', 'missing']

async function lockOrders(tx: Tx, session: Session | undefined, orderIds: string[]) {
  await locks.orders(tx, orderIds)
  const rows = await tx.order.findMany({ where: { id: { in: orderIds } } })
  if (rows.length !== orderIds.length) throw new CommandError('One of those orders was not found.')
  const orders = orderIds.map((id) => rows.find((o) => o.id === id)!)
  for (const o of orders) assertAtOrderLocation(session, o)
  return orders
}

/** Moves a set of garments to one stage and writes one event per piece. */
export async function moveGarments(tx: Tx, orderId: string, where: { stage?: { in?: string[]; notIn?: string[] } }, to: string, mode: string, actor: Actor, reason = '') {
  const garments = await tx.garment.findMany({ where: { orderId, ...where }, select: { id: true, stage: true, locationId: true } })
  const moving = garments.filter((g) => g.stage !== to)
  if (!moving.length) return 0
  await tx.garment.updateMany({ where: { id: { in: moving.map((g) => g.id) } }, data: { stage: to, ...(to === 'released' || to === 'racked' ? { assemblySlotId: null } : {}) } })
  await tx.garmentEvent.createMany({ data: moving.map((g) => ({ garmentId: g.id, orderId, fromStage: g.stage, toStage: to, mode, locationId: g.locationId, actorId: actor.userId, reason })) })
  return moving.length
}

async function begin(tx: Tx, order: Order, settings: StoreSettings, actor: Actor) {
  if (order.status !== 'received') throw new CommandError(`Order ${order.ticketNumber} is ${order.status.replace(/_/g, ' ')}, not waiting to start.`)
  if (order.needsDetail) throw new CommandError(`Order ${order.ticketNumber} must be detailed first.`)
  if (order.onHold) throw new CommandError(`Order ${order.ticketNumber} is on hold (${order.holdReason.replace(/_/g, ' ')}).`)
  // Order tracking mode has no scans: every piece moves with the order (dossier 3.2).
  if (settings.trackingLevel === 'order') await moveGarments(tx, order.id, { stage: { in: ['tagged'] } }, 'cleaning', 'begin', actor)
  await moveOrder(tx, order, 'in_process', { summary: 'Processing started', actorId: actor.userId })
  order.status = 'in_process'
}

/** `received` to `in_process`. */
export async function startProcessing(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[] }) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant')
  const orderIds = idList(input.orderIds)
  return transaction(prisma, async (tx) => {
    const orders = await lockOrders(tx, session, orderIds)
    const settings = await getSettings(tx)
    for (const order of orders) await begin(tx, order, settings, actor)
    return { orders: orders.map((o) => ({ orderId: o.id, ticketNumber: o.ticketNumber, status: 'in_process' })) }
  })
}

export type ReadyInput = { orderIds: string[]; rackLabel?: string | null; bagsOut?: number | null; hangingCount?: number | null; confirmedPieceCount?: number | null; releaseShort?: boolean | null; approvalToken?: string | null }

const rackOf = (value: unknown) => cleanText(value, 24).toUpperCase()

/**
 * `in_process` to `ready` (dossier 3.1). Garment mode: every piece is assembled
 * or later. Order mode: staff confirm the piece count. A missing piece blocks
 * it unless a manager approves "release short". Sends the ready notice.
 */
export async function markReady(prisma: PrismaClient, session: Session | undefined, input: ReadyInput) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant')
  const orderIds = idList(input.orderIds)
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const orders = await lockOrders(tx, session, orderIds)
    const settings = await getSettings(tx)
    const rackLabel = rackOf(input.rackLabel)
    const out = []
    for (const order of orders) {
      // A one-store shop in order mode taps Ready straight from the counter: processing starts on the way.
      if (order.status === 'received' && settings.trackingLevel === 'order') await begin(tx, order, settings, actor)
      if (order.status !== 'in_process') throw new CommandError(`Order ${order.ticketNumber} is ${order.status.replace(/_/g, ' ')}, so it cannot be marked ready.`)
      if (order.onHold) throw new CommandError(`Order ${order.ticketNumber} is on hold (${order.holdReason.replace(/_/g, ' ')}).`)
      if (order.channel === 'counter' && order.currentLocationId && order.intakeLocationId && order.currentLocationId !== order.intakeLocationId) throw new CommandError(`Order ${order.ticketNumber} is not back at its store yet. Receive the transfer first.`)
      const garments = await tx.garment.findMany({ where: { orderId: order.id, stage: { not: 'cancelled' } }, select: { stage: true, code: true } })
      if (!garments.length) throw new CommandError(`Order ${order.ticketNumber} has no items.`)
      const missing = garments.filter((g) => g.stage === 'missing')
      const away = garments.filter((g) => ['outsourced', 'redo'].includes(g.stage))
      if (away.length) throw new CommandError(`Order ${order.ticketNumber}: ${away.length} piece(s) are still ${away[0].stage === 'redo' ? 'being redone' : 'with an outside vendor'}.`)
      const present = garments.filter((g) => g.stage !== 'missing')
      if (settings.trackingLevel === 'garment') {
        const behind = present.filter((g) => !DONE_STAGES.includes(g.stage) && g.stage !== 'damaged')
        if (behind.length) throw new CommandError(`Order ${order.ticketNumber}: ${behind.length} of ${present.length} piece(s) are not assembled yet (${behind.slice(0, 3).map((g) => g.code).join(', ')}).`)
      } else if (orders.length === 1 && input.confirmedPieceCount != null && wholeNumber(input.confirmedPieceCount, 'Piece count', 0, 10_000) !== present.length) {
        throw new CommandError(`Order ${order.ticketNumber} has ${present.length} piece(s). Count again, or report the missing piece.`)
      }
      let short = false
      if (missing.length) {
        if (!input.releaseShort) throw new CommandError(`Order ${order.ticketNumber} has ${missing.length} missing piece(s). A manager can release it short.`)
        await requireApproval(tx, actor.session, input.approvalToken, { action: 'release_short', subjectKind: 'Order', subjectId: order.id, reason: `${missing.length} piece(s) outstanding: ${missing.map((g) => g.code).join(', ')}`.slice(0, 500) })
        short = true
      }
      await moveGarments(tx, order.id, { stage: { notIn: [...ABSENT, 'damaged', 'to_store', 'at_store'] } }, 'racked', 'complete', actor)
      const bagsOut = input.bagsOut == null ? order.bagsOut : wholeNumber(input.bagsOut, 'Bags', 0, 200)
      const hangingCount = input.hangingCount == null ? order.hangingCount : wholeNumber(input.hangingCount, 'Hanging pieces', 0, 2000)
      const now = new Date()
      await tx.assemblySlot.updateMany({ where: { orderId: order.id }, data: { orderId: null, pieceCount: 0, status: 'empty' } })
      await moveOrder(tx, order, 'ready', { summary: `Ready${rackLabel ? ` on rack ${rackLabel}` : ''}${short ? `, released short (${missing.length} piece(s) outstanding)` : ''}`, actorId: actor.userId }, { readyAt: now, rackLabel: rackLabel || order.rackLabel, bagsOut, hangingCount, releasedShort: short })
      const due = order.balanceAmount > 0 ? `Total due ${fmtMoney(order.balanceAmount, settings)}.` : order.postedToAccountAt || order.businessAccountId ? '' : 'It is paid.'
      outbox.push({ kind: 'ready', key: `${order.id}:${now.getTime()}`, customerId: order.customerId, orderId: order.id, path: `/track/${order.publicToken}`, linkLabel: order.balanceAmount > 0 ? 'See or pay your order' : 'See your order', vars: { ticket: order.ticketNumber, due, total: fmtMoney(order.totalAmount, settings) } })
      out.push({ orderId: order.id, ticketNumber: order.ticketNumber, status: 'ready', rackLabel: rackLabel || order.rackLabel, releasedShort: short, balanceAmount: order.balanceAmount })
    }
    return { orders: out }
  })
  await flush(prisma, outbox)
  // Charge on ready (store setting): after the order is ready, never part of it. A failed charge leaves the order ready with a pay link.
  await autoChargeReady(prisma, result.orders.map((o) => o.orderId))
  // Delivery and locker orders: the trip back is booked when the store books deliveries itself. Loaded here because delivery builds on this file.
  const { scheduleReadyDeliveries } = await import('./delivery')
  await scheduleReadyDeliveries(prisma, result.orders.map((o) => o.orderId))
  return result
}

/** Put ready orders on a rack, or move them. */
export async function setRack(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[]; rackLabel: string }) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant')
  const orderIds = idList(input.orderIds)
  const rackLabel = rackOf(input.rackLabel)
  return transaction(prisma, async (tx) => {
    const orders = await lockOrders(tx, session, orderIds)
    for (const order of orders) {
      if (!['in_process', 'ready', 'unclaimed'].includes(order.status)) throw new CommandError(`Order ${order.ticketNumber} is ${order.status.replace(/_/g, ' ')}; only work in the shop goes on a rack.`)
      if (order.rackLabel === rackLabel) continue
      await tx.order.update({ where: { id: order.id }, data: { rackLabel } })
      await orderEvent(tx, { orderId: order.id, kind: 'rack', summary: rackLabel ? `Rack ${order.rackLabel ? `${order.rackLabel} to ` : ''}${rackLabel}` : `Taken off rack ${order.rackLabel}`, actorId: actor.userId })
    }
    return { orders: orders.map((o) => ({ orderId: o.id, ticketNumber: o.ticketNumber, rackLabel })) }
  })
}

export type ReleaseInput = { orderIds: string[]; payment?: Omit<PaymentInput, 'orderIds'> | null; releaseUnpaid?: boolean | null; overrideReason?: string | null; approvalToken?: string | null }

/**
 * Hand the goods back (`ready` or `unclaimed` to `completed`). The payment rule
 * of 3.1: paid, or billed to a business account, or a manager's "release
 * unpaid" with a reason. A payment can be taken in the same step.
 */
export async function releaseOrder(prisma: PrismaClient, session: Session | undefined, input: ReleaseInput) {
  const actor = requireStaff(session, 'canManageOrders')
  const orderIds = idList(input.orderIds)
  if (input.payment) requireStaff(session, 'canTakePayments')
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    if (input.payment) await locks.key(tx, `payment:${cleanText(input.payment.idempotencyKey, 120)}`)
    let orders = await lockOrders(tx, session, orderIds)
    const settings = await getSettings(tx)
    for (const o of orders) {
      if (o.status === 'completed') throw new CommandError(`Order ${o.ticketNumber} was already handed back.`)
      if (!['ready', 'unclaimed'].includes(o.status)) throw new CommandError(`Order ${o.ticketNumber} is ${o.status.replace(/_/g, ' ')}, not ready.`)
    }
    let payment: TakenPayment | null = null
    if (input.payment) {
      const owing = orders.filter((o) => o.balanceAmount > 0 && !o.businessAccountId)
      if (owing.length) payment = await takeCounterPayment(tx, actor, settings, await payableOrders(tx, session, owing.map((o) => o.id)), input.payment, outbox)
      orders = await lockOrders(tx, session, orderIds)
    }
    const now = new Date()
    const out = []
    for (const order of orders) {
      let note = ''
      let data: Parameters<typeof moveOrder>[4] = {}
      if (order.balanceAmount > 0) {
        const account = order.businessAccountId ? await postToAccount(tx, order) : null
        if (account) note = `. Billed to ${account}`
        else {
          const reason = cleanText(input.overrideReason, 300)
          if (!input.releaseUnpaid) throw new CommandError(`Order ${order.ticketNumber} still owes ${fmtMoney(order.balanceAmount, settings)}. Take payment first, or ask a manager to release it unpaid.`)
          if (!reason) throw new CommandError('Say why the order is released without payment.')
          await requireApproval(tx, actor.session, input.approvalToken, { action: 'release_unpaid', subjectKind: 'Order', subjectId: order.id, amount: order.balanceAmount, reason })
          note = `. Released unpaid (${fmtMoney(order.balanceAmount, settings)} owed): ${reason}`
          data = { releaseOverrideReason: reason }
        }
      }
      const released = await moveGarments(tx, order.id, { stage: { notIn: ABSENT } }, 'released', 'release', actor)
      await moveOrder(tx, order, 'completed', { summary: `Handed back: ${released} piece(s)${note}`.slice(0, 300), actorId: actor.userId }, { ...data, completedAt: now, releasedById: actor.userId, rackLabel: '', onHold: false, holdReason: '' })
      const after = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { paymentStatus: true, balanceAmount: true } })
      out.push({ orderId: order.id, ticketNumber: order.ticketNumber, status: 'completed', paymentStatus: after.paymentStatus, balanceAmount: after.balanceAmount, pieces: released })
    }
    return { orders: out, payment }
  })
  await flush(prisma, outbox)
  return result
}

/** Posts an order's balance to its business account: it is then settled by statement, not at the counter. */
export async function postToAccount(tx: Tx, order: Order): Promise<string | null> {
  if (!order.businessAccountId) return null
  if (order.postedToAccountAt) { const a = await tx.businessAccount.findUnique({ where: { id: order.businessAccountId }, select: { name: true } }); return a?.name ?? null }
  await locks.account(tx, order.businessAccountId)
  const account = await tx.businessAccount.findUnique({ where: { id: order.businessAccountId } })
  if (!account || account.status !== 'active') return null
  if (account.creditLimitAmount > 0 && account.balanceAmount + order.balanceAmount > account.creditLimitAmount) throw new CommandError(`${account.name} would go over its credit limit. Take payment for order ${order.ticketNumber}, or ask a manager.`)
  await tx.order.update({ where: { id: order.id }, data: { postedToAccountAt: new Date() } })
  await tx.businessAccount.update({ where: { id: account.id }, data: { balanceAmount: { increment: order.balanceAmount } } })
  await recalcOrder(tx, order.id)
  await orderEvent(tx, { orderId: order.id, kind: 'invoice', summary: `Posted to account ${account.name}`, data: { businessAccountId: account.id, amount: order.balanceAmount } })
  return account.name
}

/** For mistakes (manager): `ready` back to `in_process`, or `in_process` back to `received`. Clears the rack. */
export async function reopenOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; reason: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders')
  const reason = cleanText(input.reason, 300)
  if (!reason) throw new CommandError('Say why the order is reopened.')
  return transaction(prisma, async (tx) => {
    const [order] = await lockOrders(tx, session, idList(input.orderId, 'That order was not found.'))
    if (!['in_process', 'ready', 'unclaimed'].includes(order.status)) throw new CommandError('Only an order in process or ready can be reopened.')
    const settings = await getSettings(tx)
    await requireApproval(tx, actor.session, input.approvalToken, { action: 'reopen_order', subjectKind: 'Order', subjectId: order.id, reason })
    const to = order.status === 'in_process' ? 'received' : 'in_process'
    if (to === 'in_process') await moveGarments(tx, order.id, { stage: { in: ['racked'] } }, settings.trackingLevel === 'order' ? 'cleaning' : 'assembled', 'send_back', actor, reason)
    else if (settings.trackingLevel === 'order') await moveGarments(tx, order.id, { stage: { in: ['cleaning'] } }, 'tagged', 'send_back', actor, reason)
    await moveOrder(tx, order, to, { summary: `Reopened: ${reason}`, actorId: actor.userId }, { rackLabel: '', ...(to === 'in_process' ? { readyAt: null, releasedShort: false, pickupRemindersSent: 0 } : {}) })
    return { orderId: order.id, status: to }
  })
}
