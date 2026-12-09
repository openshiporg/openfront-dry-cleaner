import type { BusinessAccount, Customer, Order, Prisma, PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { requireApproval } from './approvals'
import {
  CommandError, assertAtLocation, cleanText, getSettings, guarded, locks, moveOrder, newToken, nextNumber, orderEvent, promisedTime, requireKey, requireStaff, resolveLocation,
  transaction, wholeAmount, wholeNumber, type Actor, type Db, type Json, type Tx,
} from './business'
import { fmtDate, fmtMoney, flush, type Outbox } from './notify'
import {
  EMPTY_SNAPSHOT, buildLines, buildSnapshot, computeTotals, lineBase, recalcOrder, resolvePriceList, resolvePromo, taxFor,
  type ApprovalNeed, type BuiltLine, type LineInput, type ManualAdjustment, type PricingSnapshot, type UpchargeSnap,
} from './pricing'

export type DiscountInput = { percentBps?: number | null; amount?: number | null; label?: string | null }

export type OrderDraftInput = {
  customerId?: string | null; locationId?: string | null; lines?: LineInput[] | null; isQuickDrop?: boolean | null; bagsIn?: number | null; isExpress?: boolean | null
  priceListId?: string | null; promoCode?: string | null; promisedAt?: string | null; customerNote?: string | null; staffNote?: string | null; accountReference?: string | null
  billToAccount?: boolean | null; discount?: DiscountInput | null; approvalToken?: string | null; idempotencyKey?: string | null
}

const OPEN_FOR_EDIT = ['received', 'in_process', 'ready', 'unclaimed']

function manualDiscount(input: DiscountInput | null | undefined): ManualAdjustment[] {
  if (!input) return []
  const percentBps = input.percentBps ? wholeNumber(input.percentBps, 'Discount percent', 1, 10_000) : 0
  const amount = !percentBps && input.amount ? wholeAmount(input.amount, 'Discount', { min: 1 }) : 0
  if (!percentBps && !amount) return []
  return [{ kind: 'manual_discount', label: cleanText(input.label, 80) || 'Discount', percentBps, baseAmount: amount }]
}

function chosenTime(value: string | null | undefined) {
  if (!value) return null
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) throw new CommandError('Choose a valid ready-by time.')
  if (at.getTime() < Date.now() - 60_000) throw new CommandError('The ready-by time is in the past.')
  return at
}

/** Everything a new counter order needs, priced: shared by `priceQuote` and `createCounterOrder`. */
async function draft(db: Db, session: Session | undefined, input: OrderDraftInput) {
  const settings = await getSettings(db)
  const location = await resolveLocation(db, session, input.locationId)
  const customerId = cleanText(input.customerId, 64)
  const customer: Customer | null = customerId ? await db.customer.findUnique({ where: { id: customerId } }) : null
  if (customerId && (!customer || !customer.isActive)) throw new CommandError('That customer was not found.')
  const account: BusinessAccount | null = customer?.businessAccountId && input.billToAccount !== false ? await db.businessAccount.findUnique({ where: { id: customer.businessAccountId } }) : null
  if (account && account.status !== 'active') throw new CommandError(`${account.name} is ${account.status === 'closed' ? 'closed' : 'on hold'}. Take this order as a personal order or ask a manager.`)
  const accountReference = cleanText(input.accountReference, 80)
  const isExpress = Boolean(input.isExpress)
  const quickDrop = Boolean(input.isQuickDrop)
  const { priceList, fallbackList } = await resolvePriceList(db, { priceListId: input.priceListId, account, customer, channel: 'counter' })
  const { lines, approvals } = await buildLines(db, { settings, priceList, fallbackList, isExpress }, quickDrop ? [] : input.lines ?? [])
  const promo = input.promoCode ? await resolvePromo(db, input.promoCode, customer) : null
  const firstOrder = Boolean(customer && !account && customer.orderCount === 0)
  const snapshot = buildSnapshot({ settings, channel: 'counter', isExpress, customer, account, promo: promo?.snap ?? null, firstOrder })
  const tax = taxFor(location, customer, account, settings)
  const manual = manualDiscount(input.discount)
  const totals = computeTotals({ lines, snapshot, manual, ...tax })
  discountApproval(totals, settings.overrideLimitPct, approvals)
  const extraDays = Math.max(0, ...lines.map((l) => (l.turnaroundDaysOverride ?? 0) - settings.standardTurnaroundDays))
  const promisedAt = chosenTime(input.promisedAt) ?? (await promisedTime(db, settings, location.processingLocationId ?? location.id, { express: isExpress, extraDays }))
  return { settings, location, customer, account, accountReference, isExpress, quickDrop, priceList, fallbackList, lines, approvals, promo, snapshot, tax, manual, totals, promisedAt }
}

function discountApproval(totals: ReturnType<typeof computeTotals>, limitPct: number, approvals: ApprovalNeed[]) {
  const taken = -totals.adjustments.filter((a) => a.kind === 'manual_discount').reduce((n, a) => n + a.amount, 0)
  const goods = totals.lines.reduce((n, l) => n + l.totalAmount, 0)
  if (taken > 0 && taken * 100 > goods * limitPct) approvals.push({ action: 'price_override', amount: taken, summary: `Order discount above ${limitPct}%` })
}

const quoteLine = (l: BuiltLine, t: ReturnType<typeof computeTotals>['lines'][number]) => ({
  productId: l.productId, name: l.name, kind: l.kind, quantity: l.quantity, pieceCount: l.pieceCount, weightGrams: l.weightGrams, minimumWeightGrams: l.minimumWeightGrams, unitPrice: l.unitPrice, listUnitPrice: l.listUnitPrice,
  upcharges: l.upcharges, baseAmount: t.baseAmount, upchargeAmount: t.upchargeAmount, discountAmount: t.discountAmount, taxAmount: t.taxAmount, totalAmount: t.totalAmount, needsRelease: l.needsRelease, releaseFormText: l.releaseFormText,
})

/** What the POS shows while the order is being built: the same engine that prices the saved order. */
export async function priceQuote(prisma: PrismaClient, session: Session | undefined, input: OrderDraftInput) {
  requireStaff(session, 'canManageOrders')
  const d = await draft(guarded(prisma), session, input)
  const { totals } = d
  return {
    lines: d.lines.map((l, i) => quoteLine(l, totals.lines[i])),
    adjustments: totals.adjustments.map((a) => ({ kind: a.kind, label: a.label, amount: a.amount, taxAmount: a.taxAmount })),
    subtotalAmount: totals.subtotalAmount, discountAmount: totals.discountAmount, feesAmount: totals.feesAmount, taxAmount: totals.taxAmount, totalAmount: totals.totalAmount,
    taxName: d.tax.taxName, taxRateBps: d.tax.taxExempt ? 0 : d.tax.taxRateBps, pricesIncludeTax: d.tax.pricesIncludeTax, taxExempt: d.tax.taxExempt,
    pieceCount: d.lines.reduce((n, l) => n + l.pieceCount, 0), promisedAt: d.promisedAt.toISOString(), priceList: { id: d.priceList.id, name: d.priceList.name },
    promo: d.promo ? { code: d.promo.snap.code, applied: totals.adjustments.some((a) => a.kind === 'promo') } : null,
    billToAccount: d.account ? { id: d.account.id, name: d.account.name, requireReference: d.account.requireReference, referenceLabel: d.account.referenceLabel } : null,
    approvalNeeded: d.approvals, currencyCode: d.settings.currencyCode, paymentTiming: d.settings.counterPaymentTiming,
  }
}

/** Writes lines with their garments, tags and alteration tasks. Piece codes are `<ticket>-<nn>`, also the barcode value. */
async function insertLines(tx: Tx, order: Pick<Order, 'id' | 'ticketNumber' | 'currentLocationId' | 'promisedAt'>, lines: BuiltLine[], actor: Actor, approverId: string | null) {
  let index = (await tx.garment.aggregate({ where: { orderId: order.id }, _max: { pieceIndex: true } }))._max.pieceIndex ?? 0
  let sortOrder = await tx.orderLine.count({ where: { orderId: order.id } })
  const now = new Date()
  if (!lines.length) return
  // Four inserts whatever the size of the order: lines, garments, their first events, alteration tasks.
  const rows = await tx.orderLine.createManyAndReturn({ select: { id: true, sortOrder: true }, data: lines.map((l) => ({
    orderId: order.id, productId: l.productId, kind: l.kind, name: l.name, sectionKind: l.sectionKind, quantity: l.quantity, piecesPerUnit: l.piecesPerUnit, weightGrams: l.weightGrams, minimumWeightGrams: l.minimumWeightGrams,
    expressSurchargeBps: l.expressSurchargeBps, unitPrice: l.unitPrice, listUnitPrice: l.listUnitPrice, upcharges: l.upcharges as unknown as Json, discountAmount: l.discountAmount, overrideReason: l.overrideReason,
    overrideApprovedById: l.overrideReason || l.discountAmount ? approverId : null, taxable: l.taxable, notes: l.notes, itemNotes: l.itemNotes, releaseFormText: l.releaseFormText,
    releaseAcceptedBy: l.releaseAcceptedBy, releaseAcceptedAt: l.releaseAcceptedBy ? now : null, dueAt: l.dueAt, sortOrder: sortOrder++,
  })) })
  const first = sortOrder - lines.length
  const lineId = (i: number) => rows.find((r) => r.sortOrder === first + i)!.id
  const garments = await tx.garment.createManyAndReturn({ select: { id: true }, data: lines.flatMap((l, n) => Array.from({ length: l.pieceCount }, (_, i) => {
    const piece = l.pieces[i] ?? {}
    index++
    return {
      orderId: order.id, lineId: lineId(n), kind: l.garmentKind, pieceIndex: index, code: `${order.ticketNumber}-${String(index).padStart(2, '0')}`, stage: 'tagged', locationId: order.currentLocationId,
      description: cleanText(piece.description, 200) || l.name, color: cleanText(piece.color, 40), brand: cleanText(piece.brand, 60), material: cleanText(piece.material, 60), pattern: cleanText(piece.pattern, 60),
      conditionNotes: (Array.isArray(piece.conditionNotes) ? piece.conditionNotes.map((x) => cleanText(x, 80)).filter(Boolean).slice(0, 20) : []) as Json, conditionText: cleanText(piece.conditionText, 500), labelCode: cleanText(piece.labelCode, 64),
    }
  })) })
  if (garments.length) await tx.garmentEvent.createMany({ data: garments.map((g) => ({ garmentId: g.id, orderId: order.id, fromStage: '', toStage: 'tagged', mode: 'create', locationId: order.currentLocationId, actorId: actor.userId })) })
  const tasks = lines.flatMap((l, n) => l.tasks.map((t) => ({ lineId: lineId(n), orderId: order.id, name: t.name, detail: t.detail ?? '', priceAmount: t.priceAmount ?? 0, assignedToId: t.assignedToId || null, vendorId: t.vendorId || null, dueAt: t.dueAt ? new Date(t.dueAt) : l.dueAt ?? order.promisedAt })))
  if (tasks.length) await tx.alterationTask.createMany({ data: tasks })
}

/** Piece count and the release-form hold follow the lines. */
async function syncOrder(tx: Tx, orderId: string) {
  const [pieceCount, waiting, order] = await Promise.all([
    tx.garment.count({ where: { orderId, stage: { not: 'cancelled' } } }),
    tx.orderLine.count({ where: { orderId, status: 'active', releaseFormText: { not: '' }, releaseAcceptedAt: null } }),
    tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { onHold: true, holdReason: true } }),
  ])
  const data: Prisma.OrderUncheckedUpdateInput = { pieceCount }
  if (waiting && !order.onHold) Object.assign(data, { onHold: true, holdReason: 'awaiting_release_form' })
  if (!waiting && order.onHold && order.holdReason === 'awaiting_release_form') Object.assign(data, { onHold: false, holdReason: '' })
  await tx.order.update({ where: { id: orderId }, data })
}

async function takeApproval(tx: Tx, actor: Actor, token: string | null | undefined, orderId: string, approvals: ApprovalNeed[]) {
  if (!approvals.length) return null
  return requireApproval(tx, actor.session, token, { action: 'price_override', subjectKind: 'Order', subjectId: orderId, amount: approvals.reduce((n, a) => n + a.amount, 0), reason: approvals.map((a) => a.summary).join('; ').slice(0, 500) })
}

/** A promo use is claimed atomically, so a capped code cannot be used past its cap. */
async function claimPromo(tx: Tx, promoId: string) {
  const promo = await tx.promoCode.findUniqueOrThrow({ where: { id: promoId }, select: { maxUses: true } })
  const claimed = await tx.promoCode.updateMany({ where: { id: promoId, ...(promo.maxUses == null ? {} : { usedCount: { lt: promo.maxUses } }) }, data: { usedCount: { increment: 1 } } })
  if (!claimed.count) throw new CommandError('That promo code has been used up.')
}
const releasePromo = (tx: Tx, promoId: string) => tx.promoCode.updateMany({ where: { id: promoId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } })

const orderResult = (o: { id: string; ticketNumber: string; status: string; paymentStatus: string; totalAmount: number; balanceAmount: number; pieceCount: number; needsDetail: boolean; onHold: boolean; holdReason: string; promisedAt: Date | null; publicToken: string | null }) => ({
  orderId: o.id, ticketNumber: o.ticketNumber, status: o.status, paymentStatus: o.paymentStatus, totalAmount: o.totalAmount, balanceAmount: o.balanceAmount, pieceCount: o.pieceCount, needsDetail: o.needsDetail,
  onHold: o.onHold, holdReason: o.holdReason, promisedAt: o.promisedAt?.toISOString() ?? null, ticketUrl: `/api/print/ticket/${o.id}`, tagsUrl: `/api/print/tags/${o.id}`, trackPath: o.publicToken ? `/track/${o.publicToken}` : null,
})

/**
 * Counter drop-off (dossier 3.1): an itemised order, or a quick drop with only
 * a bag count that is detailed later. Assigns the next ticket number.
 */
export async function createCounterOrder(prisma: PrismaClient, session: Session | undefined, input: OrderDraftInput) {
  const actor = requireStaff(session, 'canManageOrders')
  const key = requireKey(input.idempotencyKey)
  const customerId = cleanText(input.customerId, 64)
  if (!customerId) throw new CommandError('Choose the customer first.')
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    const prior = await tx.order.findUnique({ where: { idempotencyKey: key } })
    if (prior) return { ...orderResult(prior), replayed: true }
    await locks.customer(tx, customerId)
    const d = await draft(tx, session, input)
    const bagsIn = input.bagsIn == null ? 0 : wholeNumber(input.bagsIn, 'Bag count', 0, 200)
    if (d.quickDrop) {
      if (!d.settings.quickDropEnabled) throw new CommandError('Quick drop is turned off in Settings.')
      if (bagsIn < 1) throw new CommandError('Enter how many bags were dropped off.')
    } else if (!d.lines.length) throw new CommandError('Add at least one item, or take it as a quick drop.')
    if (d.account?.requireReference && !d.accountReference) throw new CommandError(`Enter the ${d.account.referenceLabel || 'reference'} for ${d.account.name}.`)
    if (d.promo) await claimPromo(tx, d.promo.id)
    const now = new Date()
    const ticketNumber = String(await nextNumber(tx, 'ticket', d.settings.ticketStartNumber))
    const order = await tx.order.create({ data: {
      ticketNumber, kind: d.lines.length && d.lines.every((l) => l.kind === 'alteration') ? 'alteration_only' : 'standard', channel: 'counter', status: 'received', customerId,
      businessAccountId: d.account?.id ?? null, accountReference: d.accountReference, intakeLocationId: d.location.id, currentLocationId: d.location.id, processingLocationId: d.location.processingLocationId ?? d.location.id,
      priceListId: d.priceList.id, priceListName: d.priceList.name, isQuickDrop: d.quickDrop, needsDetail: d.quickDrop, isExpress: d.isExpress, bagsIn, promisedAt: d.promisedAt, receivedAt: now, detailedAt: d.quickDrop ? null : now,
      detailedById: d.quickDrop ? null : actor.userId, ...d.tax, currencyCode: d.settings.currencyCode, promoCodeId: d.promo?.id ?? null, promoCodeText: d.promo?.snap.code ?? '', customerNote: cleanText(input.customerNote, 1000),
      staffNote: cleanText(input.staffNote, 1000), preferencesSnapshot: (d.customer?.preferences ?? {}) as Json, pricingSnapshot: d.snapshot as unknown as Json, publicToken: newToken(), idempotencyKey: key,
    } })
    const approverId = await takeApproval(tx, actor, input.approvalToken, order.id, d.approvals)
    await insertLines(tx, order, d.lines, actor, approverId)
    for (const m of d.manual) await tx.orderAdjustment.create({ data: { orderId: order.id, kind: m.kind, label: m.label, percentBps: m.percentBps, baseAmount: m.baseAmount, isManual: true, approvedById: approverId } })
    await syncOrder(tx, order.id)
    const totals = await recalcOrder(tx, order.id)
    await tx.customer.update({ where: { id: customerId }, data: { orderCount: { increment: 1 }, lastOrderAt: now } })
    await orderEvent(tx, { orderId: order.id, kind: 'status', from: '', to: 'received', summary: d.quickDrop ? `Quick drop: ${bagsIn} bag(s)` : `Order taken: ${d.lines.reduce((n, l) => n + l.pieceCount, 0)} piece(s), ${fmtMoney(totals.totalAmount, d.settings)}`, actorId: actor.userId })
    const saved = await tx.order.findUniqueOrThrow({ where: { id: order.id } })
    outbox.push({ kind: 'order_received', key: order.id, customerId, orderId: order.id, path: `/track/${saved.publicToken}`, linkLabel: 'Follow your order', vars: { ticket: ticketNumber, promised: fmtDate(d.promisedAt, d.settings), total: fmtMoney(totals.totalAmount, d.settings), pieces: saved.pieceCount } })
    return { ...orderResult(saved), replayed: false }
  })
  await flush(prisma, outbox)
  return result
}

/** The order row a command works on, locked. Refuses another location's order. */
export async function lockedOrder(tx: Tx, session: Session | undefined, orderId: string) {
  const id = cleanText(orderId, 64)
  if (!id) throw new CommandError('That order was not found.')
  await locks.order(tx, id)
  const order = await tx.order.findUnique({ where: { id } })
  if (!order) throw new CommandError('That order was not found.')
  assertAtLocation(session, order.intakeLocationId, order.currentLocationId, order.processingLocationId)
  return order
}

export const assertAtOrderLocation = (session: Session | undefined, order: Pick<Order, 'intakeLocationId' | 'currentLocationId' | 'processingLocationId'>) => assertAtLocation(session, order.intakeLocationId, order.currentLocationId, order.processingLocationId)

const assertEditable = (order: Order) => {
  if (order.invoiceId) throw new CommandError('This order is on an invoice. Void the invoice before changing it.')
}

async function priceContext(tx: Tx, order: Order) {
  const settings = await getSettings(tx)
  const { priceList, fallbackList } = await resolvePriceList(tx, { priceListId: order.priceListId, channel: order.channel }).catch(() => resolvePriceList(tx, { channel: order.channel }))
  return { settings, ctx: { settings, priceList, fallbackList, isExpress: order.isExpress } }
}

/** Itemise a quick drop or a collected bag (dossier D7). Totals are computed and the customer is told. */
export async function detailOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; lines: LineInput[]; promisedAt?: string | null; staffNote?: string | null; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant')
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const order = await lockedOrder(tx, session, input.orderId)
    if (order.status !== 'received') throw new CommandError(order.status === 'picked_up' ? 'Receive this order at the store before detailing it.' : 'This order cannot be detailed now.')
    if (!order.needsDetail) throw new CommandError('This order is already detailed. Use Amend to change it.')
    assertEditable(order)
    const { settings, ctx } = await priceContext(tx, order)
    const { lines, approvals } = await buildLines(tx, ctx, input.lines ?? [])
    if (!lines.length) throw new CommandError('Add at least one item.')
    const approverId = await takeApproval(tx, actor, input.approvalToken, order.id, approvals)
    const now = new Date()
    const extraDays = Math.max(0, ...lines.map((l) => (l.turnaroundDaysOverride ?? 0) - settings.standardTurnaroundDays))
    const promisedAt = chosenTime(input.promisedAt) ?? order.promisedAt ?? (await promisedTime(tx, settings, order.processingLocationId, { express: order.isExpress, extraDays }))
    await insertLines(tx, { ...order, promisedAt }, lines, actor, approverId)
    await tx.order.update({ where: { id: order.id }, data: { needsDetail: false, detailedAt: now, detailedById: actor.userId, promisedAt, ...(input.staffNote != null ? { staffNote: cleanText(input.staffNote, 1000) } : {}), kind: lines.every((l) => l.kind === 'alteration') ? 'alteration_only' : order.kind } })
    await syncOrder(tx, order.id)
    const totals = await recalcOrder(tx, order.id)
    // Compensation path of 3.1: hold for the customer's approval only when the store asked for it.
    const limit = settings.requireApprovalOverEstimatePct
    const overEstimate = limit > 0 && order.estimateAmount > 0 && totals.totalAmount * 100 > order.estimateAmount * (100 + limit)
    if (overEstimate) await tx.order.update({ where: { id: order.id }, data: { onHold: true, holdReason: 'awaiting_approval' } })
    const saved = await tx.order.findUniqueOrThrow({ where: { id: order.id } })
    await orderEvent(tx, { orderId: order.id, kind: 'detail', summary: `Detailed: ${saved.pieceCount} piece(s), ${fmtMoney(totals.totalAmount, settings)}${overEstimate ? '. On hold for the customer to approve the total' : ''}`, data: { totalAmount: totals.totalAmount, estimateAmount: order.estimateAmount }, actorId: actor.userId })
    outbox.push({ kind: 'total_confirmed', key: order.id, customerId: order.customerId, orderId: order.id, path: `/track/${saved.publicToken}`, linkLabel: 'See your order', vars: { ticket: order.ticketNumber, total: fmtMoney(totals.totalAmount, settings), pieces: saved.pieceCount, promised: fmtDate(promisedAt, settings) } })
    return orderResult(saved)
  })
  await flush(prisma, outbox)
  return result
}

export type LineChange = { id: string; reweighGrams?: number | null; discountAmount?: number | null; unitPrice?: number | null; overrideReason?: string | null; notes?: string | null; releaseAcceptedBy?: string | null }
export type AmendInput = {
  orderId: string; addLines?: LineInput[] | null; removeLineIds?: string[] | null; updateLines?: LineChange[] | null; promoCode?: string | null; discount?: DiscountInput | null; clearDiscount?: boolean | null
  promisedAt?: string | null; customerNote?: string | null; staffNote?: string | null; bagsIn?: number | null; reason?: string | null; approvalToken?: string | null
}

/**
 * Add, remove or correct items after the order was taken (3.1 compensation
 * path). Garments are created or cancelled, totals recomputed, and the old and
 * new totals logged. Refused while the order is on an invoice.
 */
export async function amendOrder(prisma: PrismaClient, session: Session | undefined, input: AmendInput) {
  const actor = requireStaff(session, 'canManageOrders')
  return transaction(prisma, async (tx) => {
    const order = await lockedOrder(tx, session, input.orderId)
    assertEditable(order)
    if (!OPEN_FOR_EDIT.includes(order.status)) throw new CommandError('This order can no longer be changed.')
    if (order.needsDetail) throw new CommandError('Detail this order first.')
    const { settings, ctx } = await priceContext(tx, order)
    const limitBps = settings.overrideLimitPct * 100
    const weightUnit = ((order.pricingSnapshot as Partial<PricingSnapshot> | null)?.weightUnit ?? 'lb') as 'lb' | 'kg'
    const approvals: ApprovalNeed[] = []
    const changes: string[] = []
    const now = new Date()

    const removeIds = [...new Set((input.removeLineIds ?? []).map((id) => cleanText(id, 64)).filter(Boolean))]
    if (removeIds.length) {
      const lines = await tx.orderLine.findMany({ where: { id: { in: removeIds }, orderId: order.id, status: 'active' }, select: { id: true, name: true } })
      if (lines.length !== removeIds.length) throw new CommandError('One of those items is not on this order.')
      const gone = await tx.garment.findMany({ where: { lineId: { in: removeIds }, stage: { notIn: ['cancelled', 'released'] } }, select: { id: true, stage: true, locationId: true } })
      await tx.orderLine.updateMany({ where: { id: { in: removeIds } }, data: { status: 'cancelled' } })
      if (gone.length) {
        await tx.garment.updateMany({ where: { id: { in: gone.map((g) => g.id) } }, data: { stage: 'cancelled', assemblySlotId: null } })
        await tx.garmentEvent.createMany({ data: gone.map((g) => ({ garmentId: g.id, orderId: order.id, fromStage: g.stage, toStage: 'cancelled', mode: 'move', locationId: g.locationId, actorId: actor.userId, reason: 'Item removed from the order' })) })
      }
      await tx.alterationTask.updateMany({ where: { lineId: { in: removeIds }, status: { in: ['todo', 'in_progress'] } }, data: { status: 'cancelled' } })
      changes.push(`removed ${lines.map((l) => l.name).join(', ')}`)
    }

    for (const change of (input.updateLines ?? []).slice(0, 200)) {
      const line = await tx.orderLine.findFirst({ where: { id: cleanText(change.id, 64), orderId: order.id, status: 'active' } })
      if (!line) throw new CommandError('One of those items is not on this order.')
      const data: Prisma.OrderLineUncheckedUpdateInput = {}
      if (change.reweighGrams != null) {
        if (line.kind !== 'weight') throw new CommandError(`${line.name} is not sold by weight.`)
        data.reweighGrams = wholeNumber(change.reweighGrams, 'Weight', 1, 2_000_000)
        changes.push(`${line.name} re-weighed`)
      }
      if (change.unitPrice != null && change.unitPrice !== line.unitPrice) {
        const unitPrice = wholeAmount(change.unitPrice, `The price of ${line.name}`)
        const reason = cleanText(change.overrideReason, 200)
        if (unitPrice !== line.listUnitPrice && !reason) throw new CommandError(`Give a reason for changing the price of ${line.name}.`)
        const cut = line.listUnitPrice - unitPrice
        if (cut > 0 && cut * 10_000 > line.listUnitPrice * limitBps) approvals.push({ action: 'price_override', amount: cut * line.quantity, summary: `${line.name}: price lowered by more than ${settings.overrideLimitPct}%` })
        Object.assign(data, { unitPrice, overrideReason: unitPrice === line.listUnitPrice ? '' : reason })
        changes.push(`${line.name} price changed`)
      }
      if (change.discountAmount != null && change.discountAmount !== line.discountAmount) {
        const discountAmount = wholeAmount(change.discountAmount, 'Discount')
        const base = lineBase({ ...line, reweighGrams: (data.reweighGrams as number | undefined) ?? line.reweighGrams, unitPrice: (data.unitPrice as number | undefined) ?? line.unitPrice, upcharges: (line.upcharges ?? []) as unknown as UpchargeSnap[] }, weightUnit)
        if (discountAmount > base) throw new CommandError(`The discount on ${line.name} is more than its price.`)
        if (discountAmount * 10_000 > base * limitBps) approvals.push({ action: 'price_override', amount: discountAmount, summary: `${line.name}: discount above ${settings.overrideLimitPct}%` })
        data.discountAmount = discountAmount
        changes.push(`${line.name} discount changed`)
      }
      if (change.notes != null) data.notes = cleanText(change.notes, 1000)
      if (change.releaseAcceptedBy != null && line.releaseFormText) {
        const by = cleanText(change.releaseAcceptedBy, 120)
        Object.assign(data, { releaseAcceptedBy: by, releaseAcceptedAt: by ? now : null })
        if (by) changes.push(`${line.name} release accepted by ${by}`)
      }
      if (Object.keys(data).length) await tx.orderLine.update({ where: { id: line.id }, data })
    }

    const built = await buildLines(tx, ctx, input.addLines ?? [])
    approvals.push(...built.approvals)
    if (built.lines.length) changes.push(`added ${built.lines.map((l) => l.name).join(', ')}`)

    const snapshot: PricingSnapshot = { ...EMPTY_SNAPSHOT, ...((order.pricingSnapshot ?? {}) as Partial<PricingSnapshot>) }
    const orderData: Prisma.OrderUncheckedUpdateInput = {}
    if (input.promoCode != null) {
      const code = cleanText(input.promoCode, 40)
      if (order.promoCodeId && (!code || code.toUpperCase() !== order.promoCodeText)) { await releasePromo(tx, order.promoCodeId); Object.assign(orderData, { promoCodeId: null, promoCodeText: '' }); snapshot.promo = null; changes.push('promo removed') }
      if (code && code.toUpperCase() !== order.promoCodeText) {
        const customer = await tx.customer.findUniqueOrThrow({ where: { id: order.customerId }, select: { id: true, orderCount: true } })
        const promo = await resolvePromo(tx, code, { id: customer.id, orderCount: Math.max(0, customer.orderCount - 1) }, order.id)
        await claimPromo(tx, promo.id)
        Object.assign(orderData, { promoCodeId: promo.id, promoCodeText: promo.snap.code }); snapshot.promo = promo.snap; changes.push(`promo ${promo.snap.code} applied`)
      }
      orderData.pricingSnapshot = snapshot as unknown as Json
    }
    if (input.promisedAt) orderData.promisedAt = chosenTime(input.promisedAt)
    if (input.customerNote != null) orderData.customerNote = cleanText(input.customerNote, 1000)
    if (input.staffNote != null) orderData.staffNote = cleanText(input.staffNote, 1000)
    if (input.bagsIn != null) orderData.bagsIn = wholeNumber(input.bagsIn, 'Bag count', 0, 200)
    if (Object.keys(orderData).length) await tx.order.update({ where: { id: order.id }, data: orderData })

    const manual = manualDiscount(input.discount)
    if (manual.length || input.clearDiscount) {
      await tx.orderAdjustment.deleteMany({ where: { orderId: order.id, isManual: true, kind: 'manual_discount' } })
      for (const m of manual) await tx.orderAdjustment.create({ data: { orderId: order.id, kind: m.kind, label: m.label, percentBps: m.percentBps, baseAmount: m.baseAmount, isManual: true } })
      changes.push(manual.length ? 'order discount set' : 'order discount removed')
    }

    // New lines join after removals so piece numbers keep counting up and are never reused.
    await insertLines(tx, order, built.lines, actor, null)
    await syncOrder(tx, order.id)
    const totals = await recalcOrder(tx, order.id)
    if (manual.length) discountApproval(totals, settings.overrideLimitPct, approvals)
    const approverId = await takeApproval(tx, actor, input.approvalToken, order.id, approvals)
    if (approverId) {
      await tx.orderAdjustment.updateMany({ where: { orderId: order.id, isManual: true, kind: 'manual_discount', approvedById: null }, data: { approvedById: approverId } })
      await tx.orderLine.updateMany({ where: { orderId: order.id, status: 'active', overrideApprovedById: null, OR: [{ overrideReason: { not: '' } }, { discountAmount: { gt: 0 } }] }, data: { overrideApprovedById: approverId } })
    }
    if (!changes.length && !Object.keys(orderData).length) throw new CommandError('Nothing was changed.')
    const saved = await tx.order.findUniqueOrThrow({ where: { id: order.id } })
    await orderEvent(tx, { orderId: order.id, kind: 'amend', summary: `Amended: ${changes.join('; ') || 'notes'}. Total ${fmtMoney(totals.previousTotalAmount, settings)} to ${fmtMoney(totals.totalAmount, settings)}${input.reason ? `. ${cleanText(input.reason, 200)}` : ''}`.slice(0, 300), data: { previousTotalAmount: totals.previousTotalAmount, totalAmount: totals.totalAmount, changes }, actorId: actor.userId })
    return { ...orderResult(saved), previousTotalAmount: totals.previousTotalAmount }
  })
}

export const HOLD_REASONS = ['awaiting_approval', 'awaiting_release_form', 'awaiting_outsourced', 'awaiting_customer', 'other'] as const

/** Put an order on hold, or lift the hold. A held order cannot start processing or be marked ready. */
export async function setOrderHold(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; onHold: boolean; reason?: string | null; note?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders')
  return transaction(prisma, async (tx) => {
    const order = await lockedOrder(tx, session, input.orderId)
    if (['completed', 'cancelled', 'disposed'].includes(order.status)) throw new CommandError('This order is closed.')
    const onHold = Boolean(input.onHold)
    const reason = onHold ? cleanText(input.reason, 40) || 'other' : ''
    if (onHold && !(HOLD_REASONS as readonly string[]).includes(reason)) throw new CommandError('Choose why the order is on hold.')
    if (!onHold && order.holdReason === 'awaiting_release_form') {
      const waiting = await tx.orderLine.count({ where: { orderId: order.id, status: 'active', releaseFormText: { not: '' }, releaseAcceptedAt: null } })
      if (waiting) throw new CommandError('The customer has not accepted the release form yet. Record it on the item first.')
    }
    await tx.order.update({ where: { id: order.id }, data: { onHold, holdReason: reason } })
    await orderEvent(tx, { orderId: order.id, kind: 'hold', summary: onHold ? `On hold: ${reason.replace(/_/g, ' ')}${input.note ? `. ${cleanText(input.note, 200)}` : ''}` : `Hold lifted${input.note ? `. ${cleanText(input.note, 200)}` : ''}`, actorId: actor.userId })
    return { orderId: order.id, onHold, holdReason: reason }
  })
}

/**
 * Cancel before work starts. Goods in hand must be handed back first: staff
 * confirm that (`goodsReturned`). Money already taken must be refunded first.
 */
export async function cancelOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; reason: string; goodsReturned?: boolean | null }) {
  const actor = requireStaff(session, 'canManageOrders')
  const reason = cleanText(input.reason, 300)
  if (!reason) throw new CommandError('Say why the order is cancelled.')
  return transaction(prisma, async (tx) => {
    const order = await lockedOrder(tx, session, input.orderId)
    if (order.status === 'cancelled') return { orderId: order.id, status: 'cancelled' }
    if (!['pickup_requested', 'locker_dropped', 'received'].includes(order.status)) throw new CommandError('Work has started on this order. Reopen it first, or release it to the customer.')
    assertEditable(order)
    if (order.paidAmount > 0) throw new CommandError('This order has a payment. Refund it before cancelling.')
    if (order.status !== 'pickup_requested' && !input.goodsReturned) throw new CommandError('Hand the items back to the customer, then confirm they were returned.')
    const garments = await tx.garment.findMany({ where: { orderId: order.id, stage: { notIn: ['cancelled', 'released'] } }, select: { id: true, stage: true, locationId: true } })
    if (garments.length) {
      await tx.garment.updateMany({ where: { id: { in: garments.map((g) => g.id) } }, data: { stage: 'cancelled', assemblySlotId: null } })
      await tx.garmentEvent.createMany({ data: garments.map((g) => ({ garmentId: g.id, orderId: order.id, fromStage: g.stage, toStage: 'cancelled', mode: 'move', locationId: g.locationId, actorId: actor.userId, reason: 'Order cancelled' })) })
    }
    await tx.orderLine.updateMany({ where: { orderId: order.id, status: 'active' }, data: { status: 'cancelled' } })
    await tx.alterationTask.updateMany({ where: { orderId: order.id, status: { in: ['todo', 'in_progress'] } }, data: { status: 'cancelled' } })
    const stops = await tx.deliveryStop.findMany({ where: { orderId: order.id, status: { in: ['scheduled', 'assigned', 'en_route', 'arrived'] } }, select: { id: true, status: true } })
    for (const stop of stops) {
      await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'cancelled' } })
      await tx.stopEvent.create({ data: { stopId: stop.id, fromStatus: stop.status, toStatus: 'cancelled', note: 'Order cancelled', actorId: actor.userId } })
    }
    if (order.promoCodeId) await releasePromo(tx, order.promoCodeId)
    await tx.orderAdjustment.deleteMany({ where: { orderId: order.id, isManual: true } })
    await syncOrder(tx, order.id)
    await recalcOrder(tx, order.id)
    await moveOrder(tx, order, 'cancelled', { summary: `Cancelled: ${reason}${order.status !== 'pickup_requested' ? '. Items handed back' : ''}`, actorId: actor.userId }, { cancelledAt: new Date(), onHold: false, holdReason: '', rackLabel: '', needsDetail: false })
    await tx.customer.updateMany({ where: { id: order.customerId, orderCount: { gt: 0 } }, data: { orderCount: { decrement: 1 } } })
    return { orderId: order.id, status: 'cancelled' }
  })
}

/** Wrong customer on the ticket (manager): allowed until any payment exists. */
export async function reassignOrderCustomer(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; customerId: string; reason: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders')
  const reason = cleanText(input.reason, 300)
  const toId = cleanText(input.customerId, 64)
  if (!reason) throw new CommandError('Say why the customer is being changed.')
  return transaction(prisma, async (tx) => {
    const order = await lockedOrder(tx, session, input.orderId)
    assertEditable(order)
    if (['completed', 'cancelled', 'disposed'].includes(order.status)) throw new CommandError('This order is closed.')
    if (order.customerId === toId) throw new CommandError('The order already belongs to that customer.')
    for (const id of [order.customerId, toId].sort()) await locks.customer(tx, id)
    const payments = await tx.paymentAllocation.count({ where: { orderId: order.id, payment: { status: { notIn: ['failed', 'cancelled'] } } } })
    if (payments) throw new CommandError('This order has a payment, so its customer can no longer be changed.')
    const to = await tx.customer.findUnique({ where: { id: toId } })
    if (!to || !to.isActive) throw new CommandError('That customer was not found.')
    await requireApproval(tx, actor.session, input.approvalToken, { action: 'reassign_customer', subjectKind: 'Order', subjectId: order.id, reason })
    const from = await tx.customer.findUniqueOrThrow({ where: { id: order.customerId }, select: { firstName: true, lastName: true } })
    // The order keeps its price list and prices; only whose it is changes. The first-order discount goes with the old customer.
    const snapshot = { ...EMPTY_SNAPSHOT, ...((order.pricingSnapshot ?? {}) as Partial<PricingSnapshot>), firstOrderDiscountBps: 0, standingDiscountBps: to.standingDiscountBps }
    await tx.order.update({ where: { id: order.id }, data: { customerId: toId, businessAccountId: null, accountReference: '', taxExempt: to.taxExempt, preferencesSnapshot: (to.preferences ?? {}) as Json, pricingSnapshot: snapshot as unknown as Json } })
    await tx.deliveryStop.updateMany({ where: { orderId: order.id }, data: { customerId: toId } })
    await tx.customer.updateMany({ where: { id: order.customerId, orderCount: { gt: 0 } }, data: { orderCount: { decrement: 1 } } })
    await tx.customer.update({ where: { id: toId }, data: { orderCount: { increment: 1 }, lastOrderAt: new Date() } })
    await recalcOrder(tx, order.id)
    await orderEvent(tx, { orderId: order.id, kind: 'customer', summary: `Customer changed from ${`${from.firstName} ${from.lastName}`.trim()} to ${`${to.firstName} ${to.lastName}`.trim()}: ${reason}`.slice(0, 300), data: { fromCustomerId: order.customerId, toCustomerId: toId }, actorId: actor.userId })
    return { orderId: order.id, customerId: toId }
  })
}
