import type { Claim, ClaimLine, Order, Prisma, PrismaClient, StoreSettings } from '@prisma/client'

import { has, type Session } from '../access'
import { requireApproval } from './approvals'
import { CommandError, audit, cleanText, dateToDay, getSettings, guarded, isManager, locks, newToken, nextNumber, orderEvent, promisedTime, requireKey, requireStaff, resolveLocation, transaction, wholeAmount, wholeNumber, type Tx } from './business'
import { cardCustomer } from './cards'
import { writeCredit } from './ledger'
import { flush, fmtMoney, type Outbox } from './notify'
import { recalcOrder } from './pricing'
import { refundPayment } from './refunds'

/**
 * Issues, redo orders and claims (dossier 3.6, D17).
 * Lock order: key, order, customer, claim. A claim is only ever settled once:
 * its status moves to `settled` in the same transaction that writes the credit
 * or payout, and the credit entry, refund and payout carry the claim's key.
 */

const ISSUE_KINDS = ['missing_piece', 'damage', 'stain_remains', 'press_quality', 'wrong_item_returned', 'late', 'billing', 'other']
const CLAIM_METHODS = ['account_credit', 'refund_to_payment', 'cash', 'check']
const RESPONSIBILITY = ['undetermined', 'cleaner', 'manufacturer', 'customer', 'pre_existing']
const OPEN_CLAIM = ['open', 'investigating', 'offered', 'accepted', 'rejected_by_customer']
const REDO_ORIGIN = ['ready', 'out_for_delivery', 'completed', 'unclaimed', 'in_process']

export type IssueCard = { issueId: string; orderId: string; ticketNumber: string; kind: string; status: string; description: string; resolution: string; reportedByCustomer: boolean; pieces: string[]; redoOrderId: string | null; claimId: string | null; createdAt: string }

const issueCard = (i: { id: string; orderId: string; kind: string; status: string; description: string; resolution: string; reportedByCustomer: boolean; redoOrderId: string | null; createdAt: Date; order: { ticketNumber: string }; garments: Array<{ code: string }>; claim: { id: string } | null }): IssueCard => ({
  issueId: i.id, orderId: i.orderId, ticketNumber: i.order.ticketNumber, kind: i.kind, status: i.status, description: i.description, resolution: i.resolution, reportedByCustomer: i.reportedByCustomer,
  pieces: i.garments.map((g) => g.code), redoOrderId: i.redoOrderId, claimId: i.claim?.id ?? null, createdAt: i.createdAt.toISOString(),
})
const ISSUE_SELECT = { id: true, orderId: true, kind: true, status: true, description: true, resolution: true, reportedByCustomer: true, redoOrderId: true, createdAt: true, order: { select: { ticketNumber: true } }, garments: { select: { code: true } }, claim: { select: { id: true } } } satisfies Prisma.OrderIssueSelect

async function refreshOpenIssue(tx: Tx, orderId: string) {
  const open = await tx.orderIssue.count({ where: { orderId, status: 'open' } })
  await tx.order.update({ where: { id: orderId }, data: { hasOpenIssue: open > 0 } })
}

type Reporter = { userId: string | null; customer: boolean }

async function createIssue(tx: Tx, order: Order, input: { kind: string; description: string; garmentIds?: string[] | null }, who: Reporter) {
  const kind = cleanText(input.kind, 30)
  if (!ISSUE_KINDS.includes(kind)) throw new CommandError('Choose what went wrong.')
  const description = cleanText(input.description, 2000)
  if (kind === 'other' && description.length < 3) throw new CommandError('Tell us what happened.')
  const ids = [...new Set((input.garmentIds ?? []).map((g) => cleanText(g, 64)).filter(Boolean))]
  const garments = ids.length ? await tx.garment.findMany({ where: { id: { in: ids }, orderId: order.id }, select: { id: true, stage: true } }) : []
  if (garments.length !== ids.length) throw new CommandError('One of those pieces is not on this order.')
  // The same report again (a second tap, a resend) finds the open one.
  const same = await tx.orderIssue.findFirst({ where: { orderId: order.id, kind, description, status: 'open', reportedByCustomer: who.customer, createdAt: { gt: new Date(Date.now() - 24 * 3_600_000) } }, select: { id: true } })
  if (same) return { id: same.id, fresh: false }
  const issue = await tx.orderIssue.create({ data: { orderId: order.id, kind, description, stageWhenReported: order.status, reportedById: who.userId, reportedByCustomer: who.customer, garments: { connect: garments.map((g) => ({ id: g.id })) } } })
  await tx.order.update({ where: { id: order.id }, data: { hasOpenIssue: true } })
  await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Problem reported: ${kind.replace(/_/g, ' ')}${description ? `: ${description}` : ''}`.slice(0, 300), data: { issueId: issue.id }, actorId: who.userId, actorKind: who.customer ? 'customer' : 'staff' })
  return { id: issue.id, fresh: true }
}

async function newClaim(tx: Tx, order: Order, issueId: string | null, kind: string, statement: string, garmentIds: string[], who: Reporter) {
  if (!['damaged', 'lost'].includes(kind)) throw new CommandError('A claim is for a damaged or a lost piece.')
  const prior = await tx.claim.findFirst({ where: { orderId: order.id, kind, status: { in: OPEN_CLAIM }, ...(issueId ? { issueId } : {}) }, select: { id: true } })
  if (prior) return { id: prior.id, fresh: false }
  const claim = await tx.claim.create({ data: { number: `C${await nextNumber(tx, 'claim', 1001)}`, customerId: order.customerId, orderId: order.id, issueId, kind, customerStatement: cleanText(statement, 2000), openedById: who.userId, openedByCustomer: who.customer, publicToken: newToken() } })
  if (garmentIds.length) {
    await tx.garment.updateMany({ where: { id: { in: garmentIds }, orderId: order.id }, data: { claimStatus: 'open' } })
    await tx.claimLine.createMany({ data: (await tx.garment.findMany({ where: { id: { in: garmentIds } }, select: { id: true, description: true } })).map((g) => ({ claimId: claim.id, garmentId: g.id, description: g.description, replacementCostAmount: 0, amount: 0 })) })
  }
  await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${claim.number} opened (${kind})`, data: { claimId: claim.id }, actorId: who.userId, actorKind: who.customer ? 'customer' : 'staff' })
  return { id: claim.id, fresh: true }
}

const lockOrder = async (tx: Tx, session: Session | undefined, orderId: unknown) => {
  const { lockedOrder } = await import('./orders')
  return lockedOrder(tx, session, cleanText(orderId, 64))
}

// ── Staff: issues ───────────────────────────────────────────────────────────

export type ReportIssueInput = { orderId: string; kind: string; description?: string | null; garmentIds?: string[] | null; openClaim?: boolean | null }

export async function reportIssue(prisma: PrismaClient, session: Session | undefined, input: ReportIssueInput) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageIssues', 'canWorkPlant')
  return transaction(prisma, async (tx) => {
    const order = await lockOrder(tx, session, input.orderId)
    await locks.customer(tx, order.customerId)
    const issue = await createIssue(tx, order, { kind: input.kind, description: input.description ?? '', garmentIds: input.garmentIds }, { userId: actor.userId, customer: false })
    let claimId: string | null = null
    if (input.openClaim) {
      if (!has(session, 'canManageIssues')) throw new CommandError('Your role does not allow this.')
      claimId = (await newClaim(tx, order, issue.id, input.kind === 'missing_piece' ? 'lost' : 'damaged', input.description ?? '', [...new Set(input.garmentIds ?? [])], { userId: actor.userId, customer: false })).id
    }
    return { issueId: issue.id, claimId, replayed: !issue.fresh }
  })
}

export async function resolveIssue(prisma: PrismaClient, session: Session | undefined, input: { issueId: string; resolution: string }) {
  const actor = requireStaff(session, 'canManageIssues', 'canManageOrders')
  const resolution = cleanText(input.resolution, 1000)
  if (resolution.length < 3) throw new CommandError('Say how it was settled.')
  const seen = await guarded(prisma).orderIssue.findUnique({ where: { id: cleanText(input.issueId, 64) }, select: { orderId: true } })
  if (!seen) throw new CommandError('That issue was not found.')
  return transaction(prisma, async (tx) => {
    await lockOrder(tx, session, seen.orderId)
    const issue = await tx.orderIssue.findUniqueOrThrow({ where: { id: cleanText(input.issueId, 64) } })
    if (issue.status === 'resolved') return { issueId: issue.id, status: 'resolved', replayed: true }
    await tx.orderIssue.update({ where: { id: issue.id }, data: { status: 'resolved', resolution, resolvedById: actor.userId, resolvedAt: new Date() } })
    await refreshOpenIssue(tx, issue.orderId)
    await orderEvent(tx, { orderId: issue.orderId, kind: 'issue', summary: `Problem settled: ${resolution}`.slice(0, 300), data: { issueId: issue.id }, actorId: actor.userId })
    return { issueId: issue.id, status: 'resolved', replayed: false }
  })
}

export async function issueList(prisma: PrismaClient, session: Session | undefined, input: { status?: string | null; orderId?: string | null; take?: number | null } = {}) {
  requireStaff(session, 'canManageIssues', 'canManageOrders', 'canViewReports')
  const db = guarded(prisma)
  const status = cleanText(input.status, 20)
  const take = Math.min(Math.max(Number(input.take) || 50, 1), 200)
  const [issues, claims] = await Promise.all([
    db.orderIssue.findMany({ where: { ...(status && status !== 'all' ? { status } : status ? {} : { status: 'open' }), ...(input.orderId ? { orderId: cleanText(input.orderId, 64) } : {}) }, select: ISSUE_SELECT, orderBy: { createdAt: 'desc' }, take }),
    db.claim.findMany({ where: { status: { in: OPEN_CLAIM }, ...(input.orderId ? { orderId: cleanText(input.orderId, 64) } : {}) }, select: { id: true, number: true, kind: true, status: true, orderId: true, offeredAmount: true, order: { select: { ticketNumber: true } }, customer: { select: { firstName: true, lastName: true } } }, orderBy: { createdAt: 'desc' }, take }),
  ])
  return { issues: issues.map(issueCard), claims: claims.map((c) => ({ claimId: c.id, number: c.number, kind: c.kind, status: c.status, orderId: c.orderId, ticketNumber: c.order.ticketNumber, customerName: `${c.customer.firstName} ${c.customer.lastName}`.trim(), offeredAmount: c.offeredAmount })) }
}

// ── Redo orders ─────────────────────────────────────────────────────────────

/**
 * A new order of kind `redo` for pieces that came back wrong: lines copied at
 * no price, the same pieces (lineage kept through `redoOfGarment`), and a reason.
 * A manager can price it afterwards through `amendOrder`.
 */
export async function createRedoOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; garmentIds: string[]; reason: string; issueId?: string | null; idempotencyKey: string }) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageIssues')
  const key = requireKey(input.idempotencyKey)
  const reason = cleanText(input.reason, 300)
  if (reason.length < 3) throw new CommandError('Say why the pieces are being redone.')
  const ids = [...new Set((input.garmentIds ?? []).map((g) => cleanText(g, 64)).filter(Boolean))]
  if (!ids.length) throw new CommandError('Choose the pieces to redo.')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    const prior = await tx.order.findUnique({ where: { idempotencyKey: key }, select: { id: true, ticketNumber: true, redoOfId: true } })
    if (prior) return { orderId: prior.id, ticketNumber: prior.ticketNumber, originalOrderId: prior.redoOfId, replayed: true }
    const original = await lockOrder(tx, session, input.orderId)
    if (!REDO_ORIGIN.includes(original.status)) throw new CommandError('Only an order that is being cleaned or has come back can be redone.')
    const garments = await tx.garment.findMany({ where: { id: { in: ids }, orderId: original.id }, include: { line: true } })
    if (garments.length !== ids.length) throw new CommandError('One of those pieces is not on this order.')
    const issueId = cleanText(input.issueId, 64) || null
    if (issueId && !(await tx.orderIssue.count({ where: { id: issueId, orderId: original.id } }))) throw new CommandError('That issue is not on this order.')
    const location = await resolveLocation(tx as never, session, original.intakeLocationId)
    const now = new Date()
    const ticketNumber = String(await nextNumber(tx, 'ticket', settings.ticketStartNumber))
    // Nothing is charged: no minimum, no fees, no discounts, no tax.
    const snapshot = { ...((original.pricingSnapshot ?? {}) as Record<string, unknown>), minimumAmount: 0, deliveryFeeAmount: 0, deliveryFeeFreeOverAmount: 0, firstOrderDiscountBps: 0, standingDiscountBps: 0, promo: null, nothingOutFeeAmount: 0, roundingStep: 0 }
    const redo = await tx.order.create({ data: {
      ticketNumber, kind: 'redo', channel: 'counter', status: 'received', customerId: original.customerId, businessAccountId: original.businessAccountId, accountReference: original.accountReference, redoOfId: original.id,
      intakeLocationId: location.id, currentLocationId: original.currentLocationId ?? location.id, processingLocationId: original.processingLocationId ?? location.processingLocationId ?? location.id,
      priceListId: original.priceListId, priceListName: original.priceListName, isExpress: true, bagsIn: 0, needsDetail: false, receivedAt: now, detailedAt: now, detailedById: actor.userId, currencyCode: original.currencyCode,
      promisedAt: await promisedTime(tx, settings, location.id, { express: true }), staffNote: `Redo of ${original.ticketNumber}: ${reason}`.slice(0, 1000), preferencesSnapshot: (original.preferencesSnapshot ?? {}) as Prisma.InputJsonValue,
      pricingSnapshot: snapshot as Prisma.InputJsonValue, publicToken: newToken(), idempotencyKey: key, createdById: actor.userId, taxRateBps: 0, taxExempt: true,
    } })
    const lines = await tx.orderLine.createManyAndReturn({ select: { id: true, sortOrder: true }, data: garments.map((g, i) => ({ orderId: redo.id, productId: g.line.productId, kind: g.line.kind === 'weight' ? 'piece' : g.line.kind, name: g.line.name, sectionKind: g.line.sectionKind, quantity: 1, piecesPerUnit: 1, unitPrice: 0, listUnitPrice: 0, taxable: false, notes: `Redo: ${reason}`.slice(0, 500), sortOrder: i })) })
    const created = await tx.garment.createManyAndReturn({ select: { id: true, redoOfGarmentId: true }, data: garments.map((g, i) => ({
      orderId: redo.id, lineId: lines.find((l) => l.sortOrder === i)!.id, kind: g.kind, pieceIndex: i + 1, code: `${ticketNumber}-${String(i + 1).padStart(2, '0')}`, stage: 'tagged', locationId: redo.currentLocationId,
      description: g.description, color: g.color, brand: g.brand, material: g.material, pattern: g.pattern, conditionNotes: (g.conditionNotes ?? []) as Prisma.InputJsonValue, conditionText: g.conditionText, redoOfGarmentId: g.id,
    })) })
    await tx.garmentEvent.createMany({ data: created.map((g) => ({ garmentId: g.id, orderId: redo.id, fromStage: '', toStage: 'tagged', mode: 'create', locationId: redo.currentLocationId, actorId: actor.userId, reason })) })
    for (const g of garments) await tx.garment.update({ where: { id: g.id }, data: { redoCount: { increment: 1 }, lastRedoReason: reason } })
    await tx.order.update({ where: { id: redo.id }, data: { pieceCount: garments.length } })
    await recalcOrder(tx, redo.id)
    if (issueId) await tx.orderIssue.update({ where: { id: issueId }, data: { redoOrderId: redo.id } })
    await orderEvent(tx, { orderId: redo.id, kind: 'status', from: '', to: 'received', summary: `Redo of ${original.ticketNumber}: ${garments.length} piece(s), ${reason}`.slice(0, 300), actorId: actor.userId })
    await orderEvent(tx, { orderId: original.id, kind: 'issue', summary: `Redo order ${ticketNumber} made: ${reason}`.slice(0, 300), data: { redoOrderId: redo.id }, actorId: actor.userId })
    return { orderId: redo.id, ticketNumber, originalOrderId: original.id, pieceCount: garments.length, ticketUrl: `/api/print/ticket/${redo.id}`, tagsUrl: `/api/print/tags/${redo.id}`, replayed: false }
  })
  await flush(prisma, outbox, settings)
  return result
}

// ── Customer: report a problem ──────────────────────────────────────────────

export async function reportProblem(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; kind?: string | null; text?: string | null; garmentIds?: string[] | null; wantsClaim?: boolean | null }) {
  const { customer, staff } = await cardCustomer(guarded(prisma), session)
  if (staff) throw new CommandError('Staff report a problem from the order page.')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const orderId = cleanText(input.orderId, 64)
    await locks.order(tx, orderId)
    const order = await tx.order.findFirst({ where: { id: orderId, customerId: customer.id } })
    if (!order) throw new CommandError('That order was not found.')
    if (['pickup_requested', 'locker_dropped', 'cancelled'].includes(order.status)) throw new CommandError('This order has not reached us yet.')
    const kind = cleanText(input.kind, 30) || 'other'
    await locks.customer(tx, customer.id)
    const issue = await createIssue(tx, order, { kind, description: cleanText(input.text, 2000), garmentIds: input.garmentIds }, { userId: null, customer: true })
    let claimId: string | null = null, claimToken: string | null = null
    if (input.wantsClaim) {
      const claim = await newClaim(tx, order, issue.id, kind === 'missing_piece' ? 'lost' : 'damaged', cleanText(input.text, 2000), [...new Set(input.garmentIds ?? [])], { userId: null, customer: true })
      claimId = claim.id
      claimToken = (await tx.claim.findUniqueOrThrow({ where: { id: claim.id }, select: { publicToken: true } })).publicToken
    }
    if (issue.fresh) outbox.push({ kind: 'problem_received', key: issue.id, customerId: customer.id, orderId: order.id, claimId, path: claimToken ? `/claim/${claimToken}` : order.publicToken ? `/track/${order.publicToken}` : undefined, linkLabel: 'See your order', vars: { ticket: order.ticketNumber } })
    return { issueId: issue.id, claimId, claimPath: claimToken ? `/claim/${claimToken}` : null, replayed: !issue.fresh }
  })
  await flush(prisma, outbox, settings)
  return result
}

// ── Claims ──────────────────────────────────────────────────────────────────

/** Straight-line remaining value as a starting point for the manager (D17). It is not the Guide's table. */
export function straightLinePct(ageMonths: number | null | undefined, lifeExpectancyYears: number | null | undefined) {
  if (!ageMonths || !lifeExpectancyYears) return 0
  return Math.max(0, Math.min(100, 100 - Math.round((ageMonths * 100) / (lifeExpectancyYears * 12))))
}

const claimCard = (c: Claim & { lines: Array<ClaimLine & { garment: { code: string } | null }>; order: { ticketNumber: string; totalAmount: number }; customer?: { firstName: string; lastName: string } }, settings: StoreSettings, staff: boolean) => ({
  claimId: c.id, number: c.number, status: c.status, kind: c.kind, orderId: c.orderId, ticketNumber: c.order.ticketNumber, orderTotalAmount: c.order.totalAmount, customerStatement: c.customerStatement,
  offeredAmount: c.offeredAmount, settledAmount: c.settledAmount, method: c.method, waiveOrderCharges: c.waiveOrderCharges, denialReason: c.status === 'denied' || staff ? c.denialReason : '',
  offeredAt: c.offeredAt?.toISOString() ?? null, acceptedAt: c.acceptedAt?.toISOString() ?? null, acceptedVia: c.acceptedVia, settledAt: c.settledAt?.toISOString() ?? null, currencyCode: settings.currencyCode,
  canAccept: c.status === 'offered', publicPath: c.publicToken ? `/claim/${c.publicToken}` : null,
  lines: c.lines.map((l) => ({ lineId: l.id, garmentId: l.garmentId, piece: l.garment?.code ?? null, description: l.description, replacementCostAmount: l.replacementCostAmount, purchasedOn: dateToDay(l.purchasedOn), ageMonths: l.ageMonths, lifeExpectancyYears: l.lifeExpectancyYears, condition: l.condition,
    ...(staff ? { straightLinePct: l.straightLinePct, adjustmentPct: l.adjustmentPct } : {}), amount: l.amount })),
  ...(staff ? { investigationNotes: c.investigationNotes, responsibility: c.responsibility, customerName: c.customer ? `${c.customer.firstName} ${c.customer.lastName}`.trim() : '' } : {}),
})
const CLAIM_INCLUDE = { lines: { include: { garment: { select: { code: true } } }, orderBy: { createdAt: 'asc' } }, order: { select: { ticketNumber: true, totalAmount: true } } } satisfies Prisma.ClaimInclude

export async function claimDetail(prisma: PrismaClient, session: Session | undefined, input: { claimId: string }) {
  requireStaff(session, 'canManageIssues')
  const db = guarded(prisma)
  const [claim, settings] = await Promise.all([db.claim.findUnique({ where: { id: cleanText(input.claimId, 64) }, include: { ...CLAIM_INCLUDE, customer: { select: { firstName: true, lastName: true } }, photos: { select: { id: true, kind: true, byCustomer: true } }, issue: { select: { kind: true, description: true } } } }), getSettings(db)])
  if (!claim) throw new CommandError('That claim was not found.')
  // The intake notes and photos of the pieces sit beside the customer's statement.
  const garmentIds = claim.lines.map((l) => l.garmentId).filter((g): g is string => Boolean(g))
  const [pieces, photos] = await Promise.all([
    garmentIds.length ? db.garment.findMany({ where: { id: { in: garmentIds } }, select: { id: true, code: true, description: true, conditionNotes: true, conditionText: true } }) : [],
    db.orderPhoto.findMany({ where: { orderId: claim.orderId, OR: [{ claimId: claim.id }, ...(garmentIds.length ? [{ garmentId: { in: garmentIds } }] : [])] }, select: { id: true, kind: true, byCustomer: true, garmentId: true }, take: 60 }),
  ])
  // The order's payments, so a refund to a payment can name the one the money goes back to.
  const payments = await db.payment.findMany({ where: { allocations: { some: { orderId: claim.orderId } }, status: { in: ['succeeded', 'partially_refunded'] } }, select: { id: true, number: true, tender: true, status: true, amount: true, refundedAmount: true, capturedAt: true, allocations: { where: { orderId: claim.orderId }, select: { amount: true, refundedAmount: true } } }, orderBy: { createdAt: 'asc' }, take: 20 })
  return {
    ...claimCard(claim, settings, true), issue: claim.issue, pieces, photos: photos.map((p) => ({ ...p, url: `/api/files/order-photo/${p.id}` })),
    payments: payments.map((p) => ({ paymentId: p.id, number: p.number, tender: p.tender, status: p.status, amount: p.amount, refundedAmount: p.refundedAmount, onThisOrderAmount: p.allocations.reduce((n, a) => n + a.amount, 0), refundableOnThisOrderAmount: p.allocations.reduce((n, a) => n + a.amount - a.refundedAmount, 0), capturedAt: p.capturedAt?.toISOString() ?? null, canRefundToCard: p.tender === 'card_online' || p.tender === 'card_on_file' })),
    claimPolicyText: settings.claimPolicyText,
  }
}

export async function openClaim(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; kind: string; statement?: string | null; garmentIds?: string[] | null; issueId?: string | null }) {
  const actor = requireStaff(session, 'canManageIssues')
  return transaction(prisma, async (tx) => {
    const order = await lockOrder(tx, session, input.orderId)
    await locks.customer(tx, order.customerId)
    const issueId = cleanText(input.issueId, 64) || null
    if (issueId && !(await tx.orderIssue.count({ where: { id: issueId, orderId: order.id } }))) throw new CommandError('That issue is not on this order.')
    const ids = [...new Set((input.garmentIds ?? []).map((g) => cleanText(g, 64)).filter(Boolean))]
    if (ids.length && (await tx.garment.count({ where: { id: { in: ids }, orderId: order.id } })) !== ids.length) throw new CommandError('One of those pieces is not on this order.')
    const claim = await newClaim(tx, order, issueId, cleanText(input.kind, 20), cleanText(input.statement, 2000), ids, { userId: actor.userId, customer: false })
    const token = (await tx.claim.findUniqueOrThrow({ where: { id: claim.id }, select: { publicToken: true } })).publicToken ?? (await tx.claim.update({ where: { id: claim.id }, data: { publicToken: newToken() }, select: { publicToken: true } })).publicToken
    return { claimId: claim.id, replayed: !claim.fresh, publicPath: `/claim/${token}`, claimPath: `/claim/${token}` }
  })
}

/** Runs a claim command on one claim under its lock; the order is locked first (lock order). */
async function onClaim<T>(prisma: PrismaClient, claimId: unknown, work: (tx: Tx, claim: Claim, order: Order) => Promise<T>, session?: Session) {
  const id = cleanText(claimId, 64)
  const seen = await guarded(prisma).claim.findUnique({ where: { id }, select: { orderId: true } })
  if (!seen) throw new CommandError('That claim was not found.')
  return transaction(prisma, async (tx) => {
    const order = await lockOrder(tx, session, seen.orderId)
    await locks.claim(tx, id)
    const claim = await tx.claim.findUniqueOrThrow({ where: { id } })
    return work(tx, claim, order)
  })
}

export async function investigateClaim(prisma: PrismaClient, session: Session | undefined, input: { claimId: string; notes?: string | null; responsibility?: string | null }) {
  const actor = requireStaff(session, 'canManageIssues')
  const responsibility = cleanText(input.responsibility, 30) || 'undetermined'
  if (!RESPONSIBILITY.includes(responsibility)) throw new CommandError('Choose who is responsible.')
  return onClaim(prisma, input.claimId, async (tx, claim) => {
    if (!['open', 'investigating', 'rejected_by_customer'].includes(claim.status)) throw new CommandError(`This claim is ${claim.status.replace(/_/g, ' ')}.`)
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'investigating', investigationNotes: cleanText(input.notes, 4000) || claim.investigationNotes, responsibility, handledById: actor.userId } })
    return { claimId: claim.id, status: 'investigating' }
  }, session)
}

export type OfferLine = { garmentId?: string | null; description?: string | null; replacementCostAmount: number; purchasedOn?: string | null; ageMonths?: number | null; lifeExpectancyYears?: number | null; condition?: string | null; adjustmentPct?: number | null; amount?: number | null }

/**
 * The manager's offer. Per piece: replacement cost, age, life expectancy and condition are recorded; the
 * straight-line figure is shown as a starting point only (D17). `adjustmentPct` is the share of the
 * replacement cost the cleaner pays, as the manager decides it; the final amount is that share unless the
 * manager types an amount (never more than the replacement cost).
 */
export async function offerClaimSettlement(prisma: PrismaClient, session: Session | undefined, input: { claimId: string; lines: OfferLine[]; method?: string | null; waiveOrderCharges?: boolean | null }) {
  const actor = requireStaff(session, 'canManageIssues')
  if (!isManager(session)) throw new CommandError('A manager makes the offer.')
  const method = cleanText(input.method, 30) || 'account_credit'
  if (!CLAIM_METHODS.includes(method)) throw new CommandError('Choose how the customer will be paid.')
  const rows = Array.isArray(input.lines) ? input.lines.slice(0, 50) : []
  if (!rows.length && !input.waiveOrderCharges) throw new CommandError('Add a piece to the offer, or waive the order charges.')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await onClaim(prisma, input.claimId, async (tx, claim, order) => {
    if (!['open', 'investigating', 'offered', 'rejected_by_customer'].includes(claim.status)) throw new CommandError(`This claim is ${claim.status.replace(/_/g, ' ')}, so it cannot be offered on.`)
    // A claim without a link (an older row) gets one now, so staff can always open or copy the customer's page.
    if (!claim.publicToken) claim = await tx.claim.update({ where: { id: claim.id }, data: { publicToken: newToken() } })
    if (input.waiveOrderCharges && (order.invoiceId || order.postedToAccountAt)) throw new CommandError('This order is billed to an account, so its charges cannot be waived here.')
    const garmentIds = rows.map((r) => cleanText(r.garmentId, 64)).filter(Boolean)
    if (garmentIds.length && (await tx.garment.count({ where: { id: { in: garmentIds }, orderId: order.id } })) !== garmentIds.length) throw new CommandError('One of those pieces is not on this order.')
    const now = new Date()
    const lines = rows.map((r) => {
      const cost = wholeAmount(r.replacementCostAmount, 'The replacement cost', { min: 0, max: 100_000_000 })
      const purchasedOn = r.purchasedOn ? new Date(`${cleanText(r.purchasedOn, 10)}T00:00:00.000Z`) : null
      if (purchasedOn && Number.isNaN(purchasedOn.getTime())) throw new CommandError('Enter the purchase date as year-month-day.')
      const age = r.ageMonths != null ? wholeNumber(r.ageMonths, 'The age in months', 0, 1200) : purchasedOn ? Math.max(0, Math.floor((now.getTime() - purchasedOn.getTime()) / (30.4375 * 86_400_000))) : null
      const life = r.lifeExpectancyYears != null ? wholeNumber(r.lifeExpectancyYears, 'The life expectancy in years', 1, 100) : null
      const pct = r.adjustmentPct == null ? 100 : wholeNumber(r.adjustmentPct, 'The adjustment', 0, 100)
      const amount = r.amount != null ? wholeAmount(r.amount, 'The amount', { min: 0, max: cost }) : Math.floor((cost * pct) / 100)
      const condition = ['excellent', 'average', 'poor'].includes(cleanText(r.condition, 12)) ? cleanText(r.condition, 12) : 'average'
      return { claimId: claim.id, garmentId: cleanText(r.garmentId, 64) || null, description: cleanText(r.description, 200), replacementCostAmount: cost, purchasedOn, ageMonths: age, lifeExpectancyYears: life, condition, straightLinePct: straightLinePct(age, life), adjustmentPct: pct, amount }
    })
    const named = lines.length ? await tx.garment.findMany({ where: { id: { in: lines.map((l) => l.garmentId).filter((g): g is string => Boolean(g)) } }, select: { id: true, description: true } }) : []
    for (const l of lines) if (!l.description) l.description = named.find((g) => g.id === l.garmentId)?.description ?? 'Item'
    await tx.claimLine.deleteMany({ where: { claimId: claim.id } })
    if (lines.length) await tx.claimLine.createMany({ data: lines })
    if (garmentIds.length) await tx.garment.updateMany({ where: { id: { in: garmentIds } }, data: { claimStatus: 'open' } })
    const offered = lines.reduce((n, l) => n + l.amount, 0)
    if (!offered && !input.waiveOrderCharges) throw new CommandError('The offer comes to nothing. Add an amount, or deny the claim.')
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'offered', offeredAmount: offered, method, waiveOrderCharges: Boolean(input.waiveOrderCharges), offeredAt: now, handledById: actor.userId, acceptedAt: null, acceptedVia: 'none' } })
    await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${claim.number}: offered ${fmtMoney(offered, settings)}${input.waiveOrderCharges ? ' and the order charges' : ''}`, data: { claimId: claim.id }, actorId: actor.userId })
    outbox.push({ kind: 'claim_offer', key: `${claim.id}:${now.getTime()}`, customerId: claim.customerId, orderId: order.id, claimId: claim.id, path: `/claim/${claim.publicToken}`, linkLabel: 'Read the offer', vars: { ticket: order.ticketNumber, amount: fmtMoney(offered, settings) } })
    return { claimId: claim.id, status: 'offered', offeredAmount: offered, method, lines: lines.length, publicPath: `/claim/${claim.publicToken}`, claimPath: `/claim/${claim.publicToken}` }
  }, session)
  await flush(prisma, outbox, settings)
  return result
}

const byToken = async (prisma: PrismaClient, token: unknown) => {
  const t = cleanText(token, 200)
  const claim = t.length >= 20 ? await guarded(prisma).claim.findUnique({ where: { publicToken: t }, select: { id: true, orderId: true } }) : null
  if (!claim) throw new CommandError('That link is not valid.')
  return claim
}

/** S13: what the customer sees behind the link in the offer message. */
export async function publicClaim(prisma: PrismaClient, input: { token: string }) {
  const found = await byToken(prisma, input.token)
  const db = guarded(prisma)
  const [claim, settings] = await Promise.all([db.claim.findUniqueOrThrow({ where: { id: found.id }, include: CLAIM_INCLUDE }), getSettings(db)])
  return { claim: claimCard(claim, settings, false), claimPolicyText: settings.claimPolicyText, store: { name: settings.name, phone: settings.phone, email: settings.email } }
}

/** The customer accepts from the link (or says no). A second tap changes nothing. */
async function answerOffer(prisma: PrismaClient, token: unknown, accept: boolean) {
  const found = await byToken(prisma, token)
  return onClaim(prisma, found.id, async (tx, claim, order) => {
    if (claim.status === (accept ? 'accepted' : 'rejected_by_customer')) return { claimId: claim.id, status: claim.status, replayed: true }
    if (claim.status !== 'offered') throw new CommandError(claim.status === 'settled' ? 'This claim is already settled.' : 'There is no offer waiting for an answer.')
    const status = accept ? 'accepted' : 'rejected_by_customer'
    await tx.claim.update({ where: { id: claim.id }, data: accept ? { status, acceptedAt: new Date(), acceptedVia: 'link' } : { status } })
    await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${claim.number}: the customer ${accept ? 'accepted' : 'turned down'} the offer`, data: { claimId: claim.id }, actorKind: 'customer' })
    return { claimId: claim.id, status, replayed: false }
  })
}
export const acceptClaimOffer = (prisma: PrismaClient, input: { token: string }) => answerOffer(prisma, input.token, true)
export const rejectClaimOffer = (prisma: PrismaClient, input: { token: string }) => answerOffer(prisma, input.token, false)

/** A signed, spoken or phoned acceptance written down by a manager. */
export async function recordClaimAcceptance(prisma: PrismaClient, session: Session | undefined, input: { claimId: string; via: string; note?: string | null }) {
  const actor = requireStaff(session, 'canManageIssues')
  if (!isManager(session)) throw new CommandError('A manager records the acceptance.')
  const via = cleanText(input.via, 20)
  if (!['in_person', 'phone'].includes(via)) throw new CommandError('Say how the customer accepted: in person or by phone.')
  return onClaim(prisma, input.claimId, async (tx, claim, order) => {
    if (claim.status === 'accepted') return { claimId: claim.id, status: 'accepted', replayed: true }
    if (claim.status !== 'offered') throw new CommandError('There is no offer waiting for an answer.')
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'accepted', acceptedAt: new Date(), acceptedVia: via } })
    await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${claim.number}: accepted ${via === 'phone' ? 'by phone' : 'in person'}${input.note ? `. ${cleanText(input.note, 200)}` : ''}`, data: { claimId: claim.id }, actorId: actor.userId })
    return { claimId: claim.id, status: 'accepted', replayed: false }
  }, session)
}

export async function denyClaim(prisma: PrismaClient, session: Session | undefined, input: { claimId: string; reason: string }) {
  const actor = requireStaff(session, 'canManageIssues')
  if (!isManager(session)) throw new CommandError('A manager denies a claim.')
  const reason = cleanText(input.reason, 1000)
  if (reason.length < 3) throw new CommandError('Say why. The customer is sent the reason.')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await onClaim(prisma, input.claimId, async (tx, claim, order) => {
    if (claim.status === 'denied') return { claimId: claim.id, status: 'denied', replayed: true }
    if (!['open', 'investigating', 'offered', 'rejected_by_customer'].includes(claim.status)) throw new CommandError(`This claim is ${claim.status.replace(/_/g, ' ')}.`)
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'denied', denialReason: reason, handledById: actor.userId } })
    await tx.garment.updateMany({ where: { orderId: order.id, claimStatus: 'open' }, data: { claimStatus: 'none' } })
    await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${claim.number} denied`, data: { claimId: claim.id }, actorId: actor.userId })
    outbox.push({ kind: 'claim_denied', key: claim.id, customerId: claim.customerId, orderId: order.id, claimId: claim.id, path: `/claim/${claim.publicToken}`, linkLabel: 'Read the answer', vars: { ticket: order.ticketNumber, reason } })
    return { claimId: claim.id, status: 'denied', replayed: false }
  }, session)
  await flush(prisma, outbox, settings)
  return result
}

export async function withdrawClaim(prisma: PrismaClient, session: Session | undefined, input: { claimId: string; reason?: string | null }) {
  const actor = requireStaff(session, 'canManageIssues')
  return onClaim(prisma, input.claimId, async (tx, claim, order) => {
    if (claim.status === 'withdrawn') return { claimId: claim.id, status: 'withdrawn', replayed: true }
    if (['settled', 'denied'].includes(claim.status)) throw new CommandError(`This claim is ${claim.status}.`)
    await tx.claim.update({ where: { id: claim.id }, data: { status: 'withdrawn' } })
    await tx.garment.updateMany({ where: { orderId: order.id, claimStatus: 'open' }, data: { claimStatus: 'none' } })
    await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${claim.number} withdrawn${input.reason ? `: ${cleanText(input.reason, 200)}` : ''}`, data: { claimId: claim.id }, actorId: actor.userId })
    return { claimId: claim.id, status: 'withdrawn', replayed: false }
  }, session)
}

/**
 * Pays an accepted claim by its method, once. The claim moves to `settled` in the
 * same transaction that writes the credit, the payout or the waiver, and each of
 * those carries `claim:<id>`, so a second press (or a retry after a refusal at the
 * card processor) cannot pay twice. A card refund is made first, keyed the same way.
 */
export async function settleClaim(prisma: PrismaClient, session: Session | undefined, input: { claimId: string; paymentId?: string | null; reference?: string | null; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageIssues')
  const db = guarded(prisma)
  const id = cleanText(input.claimId, 64)
  const claim = await db.claim.findUnique({ where: { id }, select: { id: true, status: true, method: true, offeredAmount: true, number: true, orderId: true } })
  if (!claim) throw new CommandError('That claim was not found.')
  if (claim.status === 'settled') return { claimId: id, status: 'settled', settledAmount: (await db.claim.findUniqueOrThrow({ where: { id }, select: { settledAmount: true } })).settledAmount, replayed: true }
  if (claim.status !== 'accepted') throw new CommandError('The customer has not accepted an offer yet.')
  const key = `claim:${id}`
  const settings = await getSettings(db)
  const location = claim.method === 'cash' ? await resolveLocation(db, session) : null
  if (claim.method === 'refund_to_payment' && claim.offeredAmount > 0) {
    const paymentId = cleanText(input.paymentId, 64)
    if (!paymentId) throw new CommandError('Choose the payment the money goes back to.')
    // Its own keyed transaction: the same claim pressed twice finds the refund already made.
    await refundPayment(prisma, session, { paymentId, amount: claim.offeredAmount, reason: `Claim ${claim.number}`, method: 'provider', claimId: id, idempotencyKey: key, approvalToken: input.approvalToken })
  }
  const outbox: Outbox = []
  const result = await onClaim(prisma, id, async (tx, c, order) => {
    if (c.status === 'settled') return { claimId: id, status: 'settled', settledAmount: c.settledAmount, replayed: true }
    if (c.status !== 'accepted') throw new CommandError('The customer has not accepted an offer yet.')
    if (c.method !== 'refund_to_payment') await requireApproval(tx, actor.session, input.approvalToken, { action: 'credit_adjust', subjectKind: 'Claim', subjectId: id, amount: c.offeredAmount, reason: `Claim ${c.number} paid by ${c.method.replace(/_/g, ' ')}` })
    const now = new Date()
    if (c.offeredAmount > 0 && c.method === 'account_credit') await writeCredit(tx, { customerId: c.customerId, amount: c.offeredAmount, kind: 'claim', key, claimId: id, orderId: order.id, actorId: actor.userId, note: `Claim ${c.number}` })
    if (c.offeredAmount > 0 && c.method === 'cash') {
      const { moneyDate } = await import('./business')
      await tx.drawerPayout.create({ data: { locationId: location!.id, businessDate: await moneyDate(tx, settings, location!.id, now), amount: c.offeredAmount, reason: `Claim ${c.number}`, byId: actor.userId, key } })
    }
    if (c.waiveOrderCharges) {
      if (order.invoiceId || order.postedToAccountAt) throw new CommandError('This order is billed to an account, so its charges cannot be waived here.')
      if (!(await tx.orderAdjustment.count({ where: { orderId: order.id, kind: 'claim_waiver' } }))) {
        await tx.orderAdjustment.create({ data: { orderId: order.id, kind: 'claim_waiver', label: `Charges waived (claim ${c.number})`, isManual: true, approvedById: actor.userId } })
        const totals = await recalcOrder(tx, order.id)
        if (totals.balanceAmount < 0) await orderEvent(tx, { orderId: order.id, kind: 'payment', summary: `More was paid than is now owed (${fmtMoney(-totals.balanceAmount, settings)}): refund the difference`, actorId: actor.userId })
      }
    }
    await tx.claim.update({ where: { id }, data: { status: 'settled', settledAmount: c.offeredAmount, settledAt: now, handledById: actor.userId } })
    await tx.garment.updateMany({ where: { id: { in: (await tx.claimLine.findMany({ where: { claimId: id, garmentId: { not: null } }, select: { garmentId: true } })).map((l) => l.garmentId!) } }, data: { claimStatus: 'settled' } })
    await orderEvent(tx, { orderId: order.id, kind: 'issue', summary: `Claim ${c.number} settled: ${fmtMoney(c.offeredAmount, settings)} by ${c.method.replace(/_/g, ' ')}${c.waiveOrderCharges ? ', order charges waived' : ''}`.slice(0, 300), data: { claimId: id, reference: cleanText(input.reference, 120) }, actorId: actor.userId })
    await audit(tx, { actorId: actor.userId, action: 'claim_settled', subjectKind: 'Claim', subjectId: id, after: { amount: c.offeredAmount, method: c.method } })
    outbox.push({ kind: 'claim_settled', key: id, customerId: c.customerId, orderId: order.id, claimId: id, path: `/claim/${c.publicToken}`, linkLabel: 'See your claim', vars: { ticket: order.ticketNumber, amount: fmtMoney(c.offeredAmount, settings), how: c.method === 'account_credit' ? 'added to your account credit' : c.method === 'refund_to_payment' ? 'returned to your card' : c.method === 'cash' ? 'paid in cash' : 'paid by check' } })
    return { claimId: id, status: 'settled', settledAmount: c.offeredAmount, method: c.method, replayed: false }
  }, session)
  await flush(prisma, outbox, settings)
  return result
}


