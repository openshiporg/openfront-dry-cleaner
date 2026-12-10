import type { Prisma, PrismaClient } from '@prisma/client'

import { has, sessionLocationIds, type Session } from '../access'
import { CommandError, assertAtLocation, cleanText, getSettings, guarded, requireStaff } from './business'

const STAFF_READ = ['canManageOrders', 'canWorkPlant', 'canTakePayments', 'canManageIssues', 'canManageDelivery', 'canViewReports'] as const

const ORDER_ROW = {
  id: true, ticketNumber: true, status: true, paymentStatus: true, channel: true, kind: true, isExpress: true, isQuickDrop: true, needsDetail: true, onHold: true, holdReason: true, hasOpenIssue: true, releasedShort: true,
  bagsIn: true, pieceCount: true, rackLabel: true, promisedAt: true, receivedAt: true, readyAt: true, completedAt: true, createdAt: true, totalAmount: true, paidAmount: true, balanceAmount: true, currencyCode: true,
  customer: { select: { id: true, firstName: true, lastName: true, phone: true, alertNote: true } }, businessAccount: { select: { id: true, name: true } }, currentLocation: { select: { id: true, name: true, code: true } },
} satisfies Prisma.OrderSelect

/** The same location rule the generic list filter applies (dossier 5.2). */
export function orderScope(session: Session | undefined): Prisma.OrderWhereInput {
  const ids = sessionLocationIds(session)
  return ids.length ? { OR: [{ intakeLocationId: { in: ids } }, { currentLocationId: { in: ids } }, { processingLocationId: { in: ids } }] } : {}
}

const TABS: Record<string, Prisma.OrderWhereInput> = {
  awaiting_detail: { needsDetail: true, status: { in: ['picked_up', 'received'] } },
  received: { status: 'received', needsDetail: false },
  in_process: { status: 'in_process' },
  ready: { status: { in: ['ready', 'unclaimed'] } },
  out_for_delivery: { status: 'out_for_delivery' },
  completed: { status: 'completed' },
  issues: { hasOpenIssue: true },
  on_hold: { onHold: true, status: { notIn: ['completed', 'cancelled', 'disposed'] } },
  unpaid_ready: { status: { in: ['ready', 'unclaimed'] }, balanceAmount: { gt: 0 }, postedToAccountAt: null },
  late: { status: { in: ['received', 'in_process'] }, promisedAt: { lt: new Date() } },
  open: { status: { notIn: ['completed', 'cancelled', 'disposed'] } },
  cancelled: { status: 'cancelled' },
}
export const ORDER_TABS = Object.keys(TABS)

/** Orders list (P3): a tab plus a search over ticket, rack, customer name and phone. A scanned piece code finds its order. */
export async function findOrders(prisma: PrismaClient, session: Session | undefined, input: { query?: string | null; tab?: string | null; locationId?: string | null; customerId?: string | null; skip?: number | null; take?: number | null }) {
  requireStaff(session, ...STAFF_READ)
  const db = guarded(prisma)
  const tab = cleanText(input.tab, 30)
  if (tab && !TABS[tab]) throw new CommandError('That list does not exist.')
  const query = cleanText(input.query, 80)
  const take = Math.min(Math.max(Number(input.take) || 50, 1), 100)
  const skip = Math.min(Math.max(Number(input.skip) || 0, 0), 10_000)
  const and: Prisma.OrderWhereInput[] = [orderScope(session)]
  if (tab) and.push(tab === 'late' ? { ...TABS.late, promisedAt: { lt: new Date() } } : TABS[tab])
  if (input.locationId) and.push({ OR: [{ intakeLocationId: input.locationId }, { currentLocationId: input.locationId }] })
  if (input.customerId) and.push({ customerId: cleanText(input.customerId, 64) })
  if (query) {
    const digits = query.replace(/\D/g, '')
    const ticket = query.split('-')[0].trim()
    const or: Prisma.OrderWhereInput[] = [{ ticketNumber: ticket }, { rackLabel: query.toUpperCase() }, { garments: { some: { OR: [{ code: query }, { labelCode: query }] } } }]
    if (digits.length >= 4 && digits === query.replace(/[\s().+-]/g, '')) or.push({ customer: { phone: { contains: digits } } }, { ticketNumber: { startsWith: digits } })
    else for (const w of query.split(/\s+/).filter(Boolean).slice(0, 3)) or.push({ customer: { OR: [{ firstName: { contains: w, mode: 'insensitive' } }, { lastName: { contains: w, mode: 'insensitive' } }] } })
    and.push({ OR: or })
  }
  const where = { AND: and }
  const [orders, total] = await Promise.all([db.order.findMany({ where, select: ORDER_ROW, orderBy: tab === 'ready' ? { readyAt: 'asc' } : tab === 'completed' ? { completedAt: 'desc' } : [{ promisedAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], skip, take }), db.order.count({ where })])
  return { orders, total, skip, take }
}

/** Everything about one order (P4) with the buttons that are valid for its state. */
export async function orderDetail(prisma: PrismaClient, session: Session | undefined, input: { id?: string | null; ticketNumber?: string | null }) {
  requireStaff(session, ...STAFF_READ)
  const db = guarded(prisma)
  const id = cleanText(input.id, 64), ticket = cleanText(input.ticketNumber, 20).split('-')[0]
  if (!id && !ticket) throw new CommandError('That order was not found.')
  const [order, settings] = await Promise.all([db.order.findFirst({ where: { AND: [id ? { id } : { ticketNumber: ticket }, orderScope(session)] }, select: {
    ...ORDER_ROW, accountReference: true, priceListName: true, bagsOut: true, hangingCount: true, plantDueAt: true, detailedAt: true, cancelledAt: true, estimateAmount: true, subtotalAmount: true, discountAmount: true, feesAmount: true,
    taxAmount: true, tipAmount: true, refundedAmount: true, taxRateBps: true, taxName: true, pricesIncludeTax: true, taxExempt: true, promoCodeText: true, customerNote: true, staffNote: true, servicesRequested: true, preferencesSnapshot: true,
    postedToAccountAt: true, lockerNumberIn: true, lockerNumberOut: true, releaseOverrideReason: true, pickupRemindersSent: true, noticeSentAt: true, disposition: true, publicToken: true, invoiceId: true, redoOfId: true,
    intakeLocation: { select: { id: true, name: true } }, processingLocation: { select: { id: true, name: true } },
    customer: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, alertNote: true, creditBalanceAmount: true, preferences: true } },
    lines: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, kind: true, sectionKind: true, quantity: true, piecesPerUnit: true, weightGrams: true, reweighGrams: true, minimumWeightGrams: true, unitPrice: true, listUnitPrice: true, baseAmount: true, upcharges: true, upchargeAmount: true, discountAmount: true, orderDiscountAmount: true, overrideReason: true, taxable: true, taxAmount: true, totalAmount: true, notes: true, itemNotes: true, releaseFormText: true, releaseAcceptedAt: true, releaseAcceptedBy: true, dueAt: true, status: true, productId: true } },
    garments: { orderBy: { pieceIndex: 'asc' }, select: { id: true, code: true, kind: true, pieceIndex: true, stage: true, lineId: true, description: true, color: true, brand: true, material: true, pattern: true, conditionNotes: true, conditionText: true, redoCount: true, claimStatus: true, assemblySlot: { select: { number: true } }, location: { select: { id: true, name: true } } } },
    adjustments: { orderBy: { sortOrder: 'asc' }, select: { id: true, kind: true, label: true, amount: true, taxAmount: true, percentBps: true, isManual: true } },
    events: { orderBy: { at: 'desc' }, take: 100, select: { id: true, kind: true, fromStatus: true, toStatus: true, summary: true, at: true, actorKind: true, actor: { select: { id: true, name: true } } } },
    allocations: { orderBy: { createdAt: 'asc' }, select: { id: true, amount: true, refundedAmount: true, payment: { select: { id: true, number: true, tender: true, status: true, amount: true, reference: true, capturedAt: true, failureMessage: true, takenBy: { select: { name: true } } } } } },
    alterationTasks: { orderBy: { createdAt: 'asc' }, select: { id: true, lineId: true, name: true, detail: true, priceAmount: true, status: true, dueAt: true, assignedTo: { select: { id: true, name: true } } } },
    issues: { orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, kind: true, status: true, description: true, createdAt: true } },
    stops: { orderBy: { date: 'asc' }, take: 20, select: { id: true, kind: true, status: true, date: true, windowStart: true, windowEnd: true, address1: true, postalCode: true } },
    photos: { orderBy: { at: 'asc' }, take: 60, select: { id: true, kind: true, garmentId: true, at: true } },
  } }), getSettings(db)])
  if (!order) throw new CommandError('That order was not found.')
  const s = order.status
  const open = !['completed', 'cancelled', 'disposed'].includes(s)
  const orders = has(session, 'canManageOrders'), money = has(session, 'canTakePayments'), manager = has(session, 'canApproveMoney')
  const locked = Boolean(order.invoiceId)
  const owes = order.balanceAmount > 0 && !order.postedToAccountAt
  const actions = {
    detail: (orders || has(session, 'canWorkPlant')) && s === 'received' && order.needsDetail && !locked,
    amend: orders && ['received', 'in_process', 'ready', 'unclaimed'].includes(s) && !order.needsDetail && !locked,
    hold: orders && open,
    startProcessing: s === 'received' && !order.needsDetail && !order.onHold,
    markReady: (s === 'in_process' || (s === 'received' && settings.trackingLevel === 'order' && !order.needsDetail)) && !order.onHold,
    setRack: ['in_process', 'ready', 'unclaimed'].includes(s),
    takePayment: money && open && owes && !order.needsDetail && !locked,
    release: orders && ['ready', 'unclaimed'].includes(s),
    reopen: orders && ['in_process', 'ready', 'unclaimed'].includes(s),
    cancel: orders && ['pickup_requested', 'locker_dropped', 'received'].includes(s) && order.paidAmount === 0 && !locked,
    reassignCustomer: orders && open && !locked && order.allocations.every((a) => ['failed', 'cancelled'].includes(a.payment.status)),
    reportIssue: s !== 'cancelled',
    reprint: true,
    needsManager: { reopen: !manager, releaseUnpaid: !manager, releaseShort: !manager, reassignCustomer: !manager },
  }
  const { publicToken, invoiceId, ...rest } = order
  return {
    order: { ...rest, onInvoice: locked, photos: order.photos.map((p) => ({ ...p, url: `/api/files/order-photo/${p.id}` })) },
    actions, trackingLevel: settings.trackingLevel, acceptedTenders: settings.acceptedTenders,
    links: { ticket: `/api/print/ticket/${order.id}`, tags: `/api/print/tags/${order.id}`, track: publicToken ? `/track/${publicToken}` : null, invoiceId },
  }
}

/** Pickup screen (P6): the customer's ready orders with rack labels and what is owed. */
export async function readyOrdersForCustomer(prisma: PrismaClient, session: Session | undefined, input: { customerId: string }) {
  requireStaff(session, 'canManageOrders', 'canTakePayments')
  const db = guarded(prisma)
  const customerId = cleanText(input.customerId, 64)
  // Independent reads, sent together: the time of one round trip, not five.
  const [customer, ready, inProgress, settings, cards] = await Promise.all([
    db.customer.findUnique({ where: { id: customerId }, select: { id: true, firstName: true, lastName: true, phone: true, alertNote: true, creditBalanceAmount: true, businessAccount: { select: { id: true, name: true, status: true } } } }),
    db.order.findMany({ where: { AND: [{ customerId, status: { in: ['ready', 'unclaimed'] } }, orderScope(session)] }, select: { ...ORDER_ROW, bagsOut: true, hangingCount: true, postedToAccountAt: true }, orderBy: { readyAt: 'asc' }, take: 50 }),
    db.order.findMany({ where: { AND: [{ customerId, status: { in: ['pickup_requested', 'locker_dropped', 'picked_up', 'received', 'in_process', 'out_for_delivery'] } }, orderScope(session)] }, select: ORDER_ROW, orderBy: { createdAt: 'desc' }, take: 20 }),
    getSettings(db),
    db.savedCard.findMany({ where: { customerId, status: 'active' }, select: { id: true, brand: true, last4: true, isDefault: true }, take: 3 }),
  ])
  if (!customer) throw new CommandError('That customer was not found.')
  const dueAmount = ready.reduce((n, o) => n + (o.postedToAccountAt || o.businessAccount ? 0 : Math.max(o.balanceAmount, 0)), 0)
  return { customer, ready, inProgress, dueAmount, cards, acceptedTenders: settings.acceptedTenders, cashRounding: settings.cashRoundingScope === 'cash_only' ? settings.cashRounding : 'none', currencyCode: settings.currencyCode }
}

/** What a reprint needs (ticket, tags or receipt) and a line on the timeline saying who reprinted. */
export async function reprint(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; what: string }) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant', 'canTakePayments')
  const db = guarded(prisma)
  const what = cleanText(input.what, 20)
  if (!['ticket', 'tags'].includes(what)) throw new CommandError('Choose the ticket or the tags.')
  const order = await db.order.findFirst({ where: { AND: [{ id: cleanText(input.orderId, 64) }, orderScope(session)] }, select: { id: true } })
  if (!order) throw new CommandError('That order was not found.')
  await db.orderEvent.create({ data: { orderId: order.id, kind: 'print', summary: what === 'ticket' ? 'Ticket reprinted' : 'Tags reprinted', actorId: actor.userId, actorKind: 'staff' } })
  return { url: `/api/print/${what}/${order.id}` }
}

const PAYMENT_TABS: Record<string, object> = {
  all: {},
  needs_attention: { OR: [{ status: 'unknown' }, { status: 'failed', tender: 'card_on_file' }, { refunds: { some: { status: { in: ['pending', 'unknown'] } } } }] },
  succeeded: { status: { in: ['succeeded', 'partially_refunded'] } },
  refunded: { status: { in: ['partially_refunded', 'refunded'] } },
  pending: { status: { in: ['pending', 'unknown'] } },
  failed: { status: { in: ['failed', 'cancelled'] } },
}
export const PAYMENT_LIST_TABS = Object.keys(PAYMENT_TABS)

const PAYMENT_ROW = {
  id: true, number: true, tender: true, purpose: true, status: true, amount: true, tipAmount: true, refundedAmount: true, bonusAmount: true, roundingAmount: true, currencyCode: true, reference: true, failureCode: true, failureMessage: true, attempt: true, nextRetryAt: true, capturedAt: true, businessDate: true, createdAt: true,
  customer: { select: { id: true, firstName: true, lastName: true, phone: true } }, takenBy: { select: { id: true, name: true } }, location: { select: { id: true, name: true } }, savedCard: { select: { brand: true, last4: true } },
  allocations: { select: { amount: true, refundedAmount: true, order: { select: { id: true, ticketNumber: true } } } },
} as const

/** Payments list for the money screen. Location-limited staff see their locations only. */
export async function findPayments(prisma: PrismaClient, session: Session | undefined, input: { query?: string | null; tab?: string | null; locationId?: string | null; customerId?: string | null; businessDate?: string | null; skip?: number | null; take?: number | null } = {}) {
  requireStaff(session, 'canTakePayments', 'canViewReports')
  const db = guarded(prisma)
  const mine = session && !has(session, 'canManageSettings') ? (session.data.locations ?? []).map((l) => l.id) : []
  const q = cleanText(input.query, 80)
  const day = cleanText(input.businessDate, 10)
  const where = { AND: [
    PAYMENT_TABS[cleanText(input.tab, 30) || 'all'] ?? {},
    mine.length ? { OR: [{ locationId: { in: mine } }, { locationId: null }] } : {},
    input.locationId ? { locationId: cleanText(input.locationId, 64) } : {},
    input.customerId ? { customerId: cleanText(input.customerId, 64) } : {},
    /^\d{4}-\d{2}-\d{2}$/.test(day) ? { businessDate: new Date(`${day}T00:00:00.000Z`) } : {},
    q ? { OR: [{ number: { contains: q, mode: 'insensitive' as const } }, { reference: { contains: q, mode: 'insensitive' as const } }, { allocations: { some: { order: { ticketNumber: q } } } }, { customer: { OR: [{ lastName: { contains: q, mode: 'insensitive' as const } }, { phone: { contains: q } }] } }] } : {},
  ] }
  const skip = Math.max(0, Math.floor(Number(input.skip) || 0)), take = Math.min(100, Math.max(1, Math.floor(Number(input.take) || 50)))
  const [payments, total] = await Promise.all([db.payment.findMany({ where, select: PAYMENT_ROW, orderBy: { createdAt: 'desc' }, skip, take }), db.payment.count({ where })])
  return { payments, total, skip, take }
}

export async function paymentDetail(prisma: PrismaClient, session: Session | undefined, input: { id: string }) {
  requireStaff(session, 'canTakePayments', 'canViewReports')
  const db = guarded(prisma)
  const payment = await db.payment.findUnique({ where: { id: cleanText(input.id, 64) }, select: { ...PAYMENT_ROW, locationId: true, refunds: { select: { id: true, amount: true, reason: true, method: true, status: true, failureMessage: true, allocations: true, createdAt: true, requestedBy: { select: { name: true } }, approvedBy: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 50 } } })
  if (!payment) throw new CommandError('That payment was not found.')
  if (payment.locationId) assertAtLocation(session, payment.locationId)
  const card = payment.tender === 'card_online' || payment.tender === 'card_on_file'
  const refundable = ['succeeded', 'partially_refunded'].includes(payment.status) ? payment.amount - payment.refundedAmount : 0
  return {
    payment,
    refundableAmount: refundable,
    refundMethods: refundable <= 0 || payment.purpose === 'invoice' ? [] : [...(card ? ['provider'] : payment.tender === 'account_credit' ? [] : [...new Set([payment.tender, 'cash'])]), ...(payment.customer && payment.purpose !== 'credit_topup' ? ['credit'] : [])],
    actions: { settle: card && ['pending', 'unknown'].includes(payment.status), retry: payment.status === 'failed' && payment.tender === 'card_on_file', refund: refundable > 0 && payment.purpose !== 'invoice' },
    needsManager: { refund: !has(session, 'canApproveMoney') },
    links: { receipt: `/api/print/receipt/${payment.id}` },
  }
}
