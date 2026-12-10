import type { BusinessAccount, Customer, Location, PriceList, StoreSettings } from '@prisma/client'

import { CommandError, cleanText, roundDiv, wholeAmount, wholeNumber, type Db, type Json, type Tx } from './business'

/**
 * The pricing engine of dossier section 4. `computeTotals` is pure: the same
 * function prices a quote at the POS and the stored order, so the POS shows
 * exactly what will be charged. `recalcOrder` is the only writer of an order's
 * money fields.
 */

export type UpchargeSnap = { name: string; kind: 'amount' | 'percent'; amount: number; percentBps: number; taxable: boolean }

export type PriceLine = {
  kind: string
  quantity: number
  unitPrice: number
  weightGrams: number
  reweighGrams: number | null
  minimumWeightGrams: number
  expressSurchargeBps: number
  upcharges: UpchargeSnap[]
  discountAmount: number
  taxable: boolean
}

export type PromoSnap = { code: string; kind: 'percent' | 'amount'; percentBps: number; amount: number; minimumSubtotalAmount: number }

/** The store rules copied onto the order when it is taken; later setting changes never re-price it. */
export type PricingSnapshot = {
  weightUnit: 'lb' | 'kg'
  minimumAmount: number
  deliveryFeeAmount: number
  deliveryFeeFreeOverAmount: number
  excludeDeliveryFeeFromDiscount: boolean
  taxDeliveryFee: boolean
  taxExpressFee: boolean
  firstOrderDiscountBps: number
  standingDiscountBps: number
  promo: PromoSnap | null
  nothingOutFeeAmount: number
  roundingStep: number
}

export type ManualAdjustment = { id?: string; kind: 'manual_discount' | 'claim_waiver' | 'rounding'; label: string; percentBps: number; baseAmount: number }

export type TotalsInput = { lines: PriceLine[]; snapshot: PricingSnapshot; manual: ManualAdjustment[]; taxRateBps: number; pricesIncludeTax: boolean; taxExempt: boolean }

export type ComputedAdjustment = { id?: string; kind: string; label: string; amount: number; baseAmount: number; taxable: boolean; taxAmount: number; percentBps: number; isManual: boolean }

export type Totals = {
  lines: Array<{ baseAmount: number; upchargeAmount: number; discountAmount: number; orderDiscountAmount: number; taxAmount: number; totalAmount: number }>
  adjustments: ComputedAdjustment[]
  subtotalAmount: number
  discountAmount: number
  feesAmount: number
  taxAmount: number
  totalAmount: number
}

/** 1 lb = 453.59237 g, kept as integers. */
const GRAMS_PER_UNIT = { lb: [45_359_237, 100_000], kg: [1000, 1] } as const

export function lineBase(line: PriceLine, weightUnit: 'lb' | 'kg') {
  if (line.kind !== 'weight') return line.unitPrice * line.quantity
  const grams = Math.max(line.reweighGrams ?? line.weightGrams, line.minimumWeightGrams)
  const [per, scale] = GRAMS_PER_UNIT[weightUnit]
  return roundDiv(grams * line.unitPrice * scale, per)
}

const pct = (amount: number, bps: number) => roundDiv(amount * bps, 10_000)

export function computeTotals(input: TotalsInput): Totals {
  const { snapshot: s } = input
  const rate = input.taxExempt ? 0 : input.taxRateBps
  const taxOn = (base: number) => (base <= 0 || !rate ? 0 : input.pricesIncludeTax ? base - roundDiv(base * 10_000, 10_000 + rate) : pct(base, rate))

  // 1. Lines: base, upcharges, line discount.
  const lines = input.lines.map((line) => {
    const base = lineBase(line, s.weightUnit)
    const ups = line.upcharges.map((u) => ({ taxable: u.taxable, amount: u.kind === 'percent' ? pct(base, u.percentBps) : u.amount * line.quantity }))
    const upchargeAmount = ups.reduce((n, u) => n + u.amount, 0)
    const discount = Math.min(Math.max(line.discountAmount, 0), base)
    const net = base - discount + upchargeAmount
    const taxableNet = (line.taxable ? base - discount : 0) + ups.filter((u) => u.taxable).reduce((n, u) => n + u.amount, 0)
    return { base, upchargeAmount, discount, net, taxableNet, expressFee: pct(base, line.expressSurchargeBps), orderDiscount: 0 }
  })
  const goods = lines.reduce((n, l) => n + l.net, 0)
  const waived = input.manual.some((m) => m.kind === 'claim_waiver')
  const hasLines = lines.length > 0

  // 4 (amounts fixed before discounts so nothing is circular). Minimum, delivery fee, express fee.
  const minimumFee = !waived && hasLines && goods < s.minimumAmount ? s.minimumAmount - goods : 0
  const deliveryFee = !waived && hasLines && s.deliveryFeeAmount > 0 && (s.deliveryFeeFreeOverAmount === 0 || goods < s.deliveryFeeFreeOverAmount) ? s.deliveryFeeAmount : 0
  const expressFee = waived ? 0 : lines.reduce((n, l) => n + l.expressFee, 0)
  const nothingOutFee = waived ? 0 : s.nothingOutFeeAmount

  // 2 and 3. Order discounts, in order, each on what is left.
  const feeDiscounted = !s.excludeDeliveryFeeFromDiscount && deliveryFee > 0
  const discountBase = goods + (feeDiscounted ? deliveryFee : 0)
  let running = discountBase
  const adjustments: ComputedAdjustment[] = []
  const discount = (kind: string, label: string, amount: number, extra: Partial<ComputedAdjustment> = {}) => {
    const taken = Math.min(Math.max(amount, 0), running)
    running -= taken
    adjustments.push({ kind, label, amount: -taken, baseAmount: 0, taxable: false, taxAmount: 0, percentBps: 0, isManual: false, ...extra })
  }
  if (s.firstOrderDiscountBps > 0 && hasLines) discount('first_order', 'First order discount', pct(running, s.firstOrderDiscountBps), { percentBps: s.firstOrderDiscountBps })
  if (s.standingDiscountBps > 0 && hasLines) discount('standing', 'Customer discount', pct(running, s.standingDiscountBps), { percentBps: s.standingDiscountBps })
  for (const m of input.manual.filter((m) => m.kind === 'manual_discount')) {
    discount('manual_discount', m.label || 'Discount', m.percentBps > 0 ? pct(running, m.percentBps) : m.baseAmount, { id: m.id, percentBps: m.percentBps, baseAmount: m.baseAmount, isManual: true })
  }
  if (s.promo && hasLines && goods >= s.promo.minimumSubtotalAmount) {
    discount('promo', `Promo ${s.promo.code}`, s.promo.kind === 'percent' ? pct(running, s.promo.percentBps) : s.promo.amount, { percentBps: s.promo.kind === 'percent' ? s.promo.percentBps : 0 })
  }
  for (const m of input.manual.filter((m) => m.kind === 'claim_waiver')) discount('claim_waiver', m.label || 'Charges waived', running, { id: m.id, isManual: true })
  const orderDiscount = discountBase - running

  // Share the order discount across lines (and the delivery fee when it is discountable), by size.
  const parts = [...lines.map((l) => l.net), ...(feeDiscounted ? [deliveryFee] : [])]
  const shares = parts.map((net) => (discountBase > 0 ? Math.floor((orderDiscount * net) / discountBase) : 0))
  let left = orderDiscount - shares.reduce((n, x) => n + x, 0)
  for (let i = 0; left > 0 && i < parts.length; i++) {
    const room = parts[i] - shares[i]
    if (room > 0) { shares[i]++; left-- }
  }
  lines.forEach((l, i) => { l.orderDiscount = shares[i] })
  const feeDiscount = feeDiscounted ? shares[lines.length] : 0

  // 5. Tax: per line on the discounted amount, rounded per line, then summed.
  const outLines = lines.map((l) => {
    const taxableShare = l.net > 0 ? roundDiv(l.orderDiscount * l.taxableNet, l.net) : 0
    return { baseAmount: l.base, upchargeAmount: l.upchargeAmount, discountAmount: l.discount, orderDiscountAmount: l.orderDiscount, taxAmount: taxOn(l.taxableNet - taxableShare), totalAmount: l.net }
  })
  const fee = (kind: string, label: string, amount: number, taxable: boolean, taxBase = amount) => {
    if (amount <= 0) return
    adjustments.push({ kind, label, amount, baseAmount: 0, taxable, taxAmount: taxable ? taxOn(taxBase) : 0, percentBps: 0, isManual: false })
  }
  fee('minimum', 'Minimum order adjustment', minimumFee, input.lines.some((l) => l.taxable))
  fee('delivery_fee', 'Delivery fee', deliveryFee, s.taxDeliveryFee, deliveryFee - feeDiscount)
  fee('express_fee', 'Express service', expressFee, s.taxExpressFee)
  fee('nothing_out_fee', 'Nothing to pick up fee', nothingOutFee, false)

  const subtotalAmount = lines.reduce((n, l) => n + l.base + l.upchargeAmount, 0)
  const discountAmount = lines.reduce((n, l) => n + l.discount, 0) + orderDiscount
  const feesAmount = minimumFee + deliveryFee + expressFee + nothingOutFee
  const taxAmount = outLines.reduce((n, l) => n + l.taxAmount, 0) + adjustments.reduce((n, a) => n + a.taxAmount, 0)
  let totalAmount = subtotalAmount - discountAmount + feesAmount + (input.pricesIncludeTax ? 0 : taxAmount)

  // Rounding for countries without small coins: every order, or a row added when cash is taken.
  if (s.roundingStep > 0 && totalAmount > 0) {
    const rounded = roundDiv(totalAmount, s.roundingStep) * s.roundingStep
    if (rounded !== totalAmount) adjustments.push({ kind: 'rounding', label: 'Rounding', amount: rounded - totalAmount, baseAmount: 0, taxable: false, taxAmount: 0, percentBps: 0, isManual: false })
    totalAmount = rounded
  }
  for (const m of input.manual.filter((m) => m.kind === 'rounding')) {
    adjustments.push({ id: m.id, kind: 'rounding', label: m.label || 'Cash rounding', amount: m.baseAmount, baseAmount: m.baseAmount, taxable: false, taxAmount: 0, percentBps: 0, isManual: true })
    totalAmount += m.baseAmount
  }
  return { lines: outLines, adjustments, subtotalAmount, discountAmount, feesAmount, taxAmount, totalAmount }
}

const PAID_STATES = ['succeeded', 'partially_refunded', 'refunded']

export function paymentStatusOf(o: { totalAmount: number; paidAmount: number; refundedAmount: number; posted: boolean; hasLines: boolean }) {
  if (o.totalAmount > 0 ? o.paidAmount >= o.totalAmount : o.hasLines && o.refundedAmount === 0) return 'paid'
  if (o.refundedAmount > 0) return o.paidAmount > 0 ? 'partially_refunded' : 'refunded'
  if (o.posted) return 'on_account'
  return o.paidAmount > 0 ? 'partially_paid' : 'unpaid'
}

const asSnapshot = (value: unknown): PricingSnapshot => ({ ...EMPTY_SNAPSHOT, ...((value && typeof value === 'object' ? value : {}) as Partial<PricingSnapshot>) })
export const EMPTY_SNAPSHOT: PricingSnapshot = { weightUnit: 'lb', minimumAmount: 0, deliveryFeeAmount: 0, deliveryFeeFreeOverAmount: 0, excludeDeliveryFeeFromDiscount: true, taxDeliveryFee: false, taxExpressFee: false, firstOrderDiscountBps: 0, standingDiscountBps: 0, promo: null, nothingOutFeeAmount: 0, roundingStep: 0 }

/**
 * Recomputes one order from its lines, its manual adjustments and its payments,
 * and writes every money field. The caller holds the `dc-order` lock.
 */
export async function recalcOrder(tx: Tx, orderId: string) {
  // One read for everything the sums need: the order, its lines, its adjustments and the payments against it.
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: {
    id: true, pricingSnapshot: true, taxRateBps: true, pricesIncludeTax: true, taxExempt: true, postedToAccountAt: true, totalAmount: true, paymentStatus: true,
    lines: { where: { status: 'active' }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    adjustments: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    allocations: { where: { payment: { status: { in: PAID_STATES } } }, select: { amount: true, refundedAmount: true, payment: { select: { amount: true, tipAmount: true } } } },
  } })
  const lines = order.lines
  const manualRows = order.adjustments.filter((a) => a.isManual)
  const totals = computeTotals({
    lines: lines.map((l) => ({ kind: l.kind, quantity: l.quantity, unitPrice: l.unitPrice, weightGrams: l.weightGrams, reweighGrams: l.reweighGrams, minimumWeightGrams: l.minimumWeightGrams, expressSurchargeBps: l.expressSurchargeBps, upcharges: (l.upcharges ?? []) as unknown as UpchargeSnap[], discountAmount: l.discountAmount, taxable: l.taxable })),
    snapshot: asSnapshot(order.pricingSnapshot),
    manual: manualRows.map((m) => ({ id: m.id, kind: m.kind as ManualAdjustment['kind'], label: m.label, percentBps: m.percentBps, baseAmount: m.baseAmount })),
    taxRateBps: order.taxRateBps, pricesIncludeTax: order.pricesIncludeTax, taxExempt: order.taxExempt,
  })
  // Only rows whose numbers moved are written, so a payment (which changes no line) costs no line writes.
  for (const [i, line] of lines.entries()) {
    const t = totals.lines[i]
    if (line.baseAmount === t.baseAmount && line.upchargeAmount === t.upchargeAmount && line.discountAmount === t.discountAmount && line.orderDiscountAmount === t.orderDiscountAmount && line.taxAmount === t.taxAmount && line.totalAmount === t.totalAmount) continue
    await tx.orderLine.update({ where: { id: line.id }, data: { baseAmount: t.baseAmount, upchargeAmount: t.upchargeAmount, discountAmount: t.discountAmount, orderDiscountAmount: t.orderDiscountAmount, taxAmount: t.taxAmount, totalAmount: t.totalAmount } })
  }
  const shape = (a: { kind: string; label: string; amount: number; taxable: boolean; taxAmount: number; percentBps: number; sortOrder: number }) => [a.kind, a.label, a.amount, a.taxable, a.taxAmount, a.percentBps, a.sortOrder].join('|')
  const wanted = totals.adjustments.map((a, i) => ({ id: a.id, baseAmount: a.baseAmount, data: { kind: a.kind, label: a.label, amount: a.amount, taxable: a.taxable, taxAmount: a.taxAmount, percentBps: a.percentBps, sortOrder: i } }))
  const computedRows = order.adjustments.filter((a) => !a.isManual)
  const computedWanted = wanted.filter((a) => !a.id)
  if (computedRows.map(shape).join('~') !== computedWanted.map((a) => shape(a.data)).join('~')) {
    if (computedRows.length) await tx.orderAdjustment.deleteMany({ where: { orderId, isManual: false } })
    if (computedWanted.length) await tx.orderAdjustment.createMany({ data: computedWanted.map((a) => ({ ...a.data, orderId, isManual: false, baseAmount: a.baseAmount })) })
  }
  for (const a of wanted.filter((x) => x.id)) {
    const row = manualRows.find((m) => m.id === a.id)
    if (!row || shape(row) !== shape(a.data)) await tx.orderAdjustment.update({ where: { id: a.id }, data: a.data })
  }
  const allocations = order.allocations
  const refundedAmount = allocations.reduce((n, a) => n + a.refundedAmount, 0)
  const paidAmount = allocations.reduce((n, a) => n + a.amount, 0) - refundedAmount
  // A tip sits on the payment; an order shows its share when one payment covered several orders.
  const tipAmount = allocations.reduce((n, a) => { const goods = a.payment.amount - a.payment.tipAmount; return n + (goods > 0 ? roundDiv(a.payment.tipAmount * a.amount, goods) : 0) }, 0)
  const paymentStatus = paymentStatusOf({ totalAmount: totals.totalAmount, paidAmount, refundedAmount, posted: Boolean(order.postedToAccountAt), hasLines: lines.length > 0 })
  await tx.order.update({ where: { id: orderId }, data: {
    subtotalAmount: totals.subtotalAmount, discountAmount: totals.discountAmount, feesAmount: totals.feesAmount, taxAmount: totals.taxAmount, tipAmount,
    totalAmount: totals.totalAmount, paidAmount, refundedAmount, balanceAmount: totals.totalAmount - paidAmount, paymentStatus,
  } })
  return { ...totals, paidAmount, refundedAmount, balanceAmount: totals.totalAmount - paidAmount, paymentStatus, previousTotalAmount: order.totalAmount, previousPaymentStatus: order.paymentStatus }
}

// ---------------------------------------------------------------------------
// Building lines from what the counter entered
// ---------------------------------------------------------------------------

export type TaskInput = { name?: string; detail?: string; priceAmount?: number; dueAt?: string; assignedToId?: string; vendorId?: string }
export type PieceInput = { description?: string; color?: string; brand?: string; material?: string; pattern?: string; conditionNotes?: unknown; conditionText?: string; labelCode?: string }
export type LineInput = {
  productId?: string | null; name?: string | null; kind?: string | null; quantity?: number | null; weightGrams?: number | null
  unitPrice?: number | null; overrideReason?: string | null; discountAmount?: number | null; upchargeIds?: string[] | null; taxable?: boolean | null
  notes?: string | null; itemNotes?: unknown; pieces?: PieceInput[] | null; tasks?: TaskInput[] | null; releaseAcceptedBy?: string | null; dueAt?: string | null
}

export type PriceContext = { settings: StoreSettings; priceList: PriceList; fallbackList: PriceList | null; isExpress: boolean }

export type BuiltLine = PriceLine & {
  productId: string | null; name: string; sectionKind: string; piecesPerUnit: number; listUnitPrice: number; overrideReason: string
  notes: string; itemNotes: Json; pieces: PieceInput[]; tasks: Array<TaskInput & { name: string; detail: string; priceAmount: number }>; pieceCount: number; garmentKind: 'piece' | 'bag'
  releaseFormText: string; releaseAcceptedBy: string; needsRelease: boolean; dueAt: Date | null; isOutsourcedByDefault: boolean; turnaroundDaysOverride: number | null
}

/** What a manager must approve before these lines can be saved by someone who is not one. */
export type ApprovalNeed = { action: 'price_override'; amount: number; summary: string }

const notePairs = (value: unknown): Array<{ group: string; label: string }> =>
  (Array.isArray(value) ? value : []).map((n) => ({ group: cleanText((n as { group?: unknown })?.group, 40), label: cleanText((n as { label?: unknown })?.label, 80) })).filter((n) => n.label).slice(0, 30)

export async function buildLines(db: Db, ctx: PriceContext, inputs: LineInput[]): Promise<{ lines: BuiltLine[]; approvals: ApprovalNeed[] }> {
  if (inputs.length > 200) throw new CommandError('An order can have at most 200 lines.')
  const productIds = [...new Set(inputs.map((l) => l.productId).filter(Boolean))] as string[]
  const upchargeIds = [...new Set(inputs.flatMap((l) => l.upchargeIds ?? []))]
  const listIds = [ctx.priceList.id, ...(ctx.fallbackList && ctx.fallbackList.id !== ctx.priceList.id ? [ctx.fallbackList.id] : [])]
  const [products, entries, upcharges] = await Promise.all([
    productIds.length ? db.product.findMany({ where: { id: { in: productIds } }, include: { section: true, requiresReleaseForm: true } }) : [],
    productIds.length ? db.priceListEntry.findMany({ where: { productId: { in: productIds }, priceListId: { in: listIds } } }) : [],
    upchargeIds.length ? db.upcharge.findMany({ where: { id: { in: upchargeIds }, isActive: true }, include: { sections: { select: { id: true } }, products: { select: { id: true } } } }) : [],
  ])
  const limitBps = ctx.settings.overrideLimitPct * 100
  const approvals: ApprovalNeed[] = []
  const lines: BuiltLine[] = []

  for (const input of inputs) {
    const product = input.productId ? products.find((p) => p.id === input.productId) : null
    if (input.productId && (!product || !product.isActive)) throw new CommandError('One of the items is no longer on the price list.')
    const tasks = (input.tasks ?? []).map((t) => ({ ...t, name: cleanText(t.name, 120), detail: cleanText(t.detail, 2000), priceAmount: wholeAmount(t.priceAmount ?? 0, 'Task price') })).filter((t) => t.name).slice(0, 20)
    const sectionKind = product?.section.kind ?? (tasks.length || input.kind === 'alteration' ? 'alteration' : 'custom')
    const kind = product ? (product.pricingKind === 'weight' ? 'weight' : sectionKind === 'alteration' || tasks.length ? 'alteration' : 'piece') : tasks.length || input.kind === 'alteration' ? 'alteration' : 'custom'
    const name = product?.name ?? cleanText(input.name, 120)
    if (!name) throw new CommandError('Name the custom item.')
    const quantity = wholeNumber(input.quantity ?? 1, 'Quantity', 1, 500)

    // Unit price: the order's price list, else the store default; express price when one is set.
    const entry = product ? entries.find((e) => e.productId === product.id && e.priceListId === ctx.priceList.id) ?? entries.find((e) => e.productId === product.id) : null
    const hasExpressPrice = Boolean(ctx.isExpress && entry?.expressPrice != null)
    const tasksPrice = tasks.reduce((n, t) => n + t.priceAmount, 0)
    let listUnitPrice: number
    if (tasks.length && input.unitPrice == null && !entry) listUnitPrice = tasksPrice
    else if (entry) listUnitPrice = (hasExpressPrice ? entry.expressPrice! : entry.price) + (kind === 'alteration' ? tasksPrice : 0)
    else if (!product || product.pricingKind === 'quoted') {
      if (input.unitPrice == null) throw new CommandError(`Enter a price for ${name}.`)
      listUnitPrice = wholeAmount(input.unitPrice, `The price of ${name}`)
    } else throw new CommandError(`${name} has no price on the ${ctx.priceList.name} price list.`)

    let unitPrice = listUnitPrice
    let overrideReason = ''
    if (input.unitPrice != null && wholeAmount(input.unitPrice, `The price of ${name}`) !== listUnitPrice) {
      unitPrice = wholeAmount(input.unitPrice, `The price of ${name}`)
      overrideReason = cleanText(input.overrideReason, 200)
      if (!overrideReason) throw new CommandError(`Give a reason for changing the price of ${name}.`)
      const cut = listUnitPrice - unitPrice
      if (cut > 0 && cut * 10_000 > listUnitPrice * limitBps) approvals.push({ action: 'price_override', amount: cut * quantity, summary: `${name}: price lowered by more than ${ctx.settings.overrideLimitPct}%` })
    }

    const weightGrams = kind === 'weight' ? wholeNumber(input.weightGrams ?? 0, 'Weight', 1, 2_000_000) : 0
    const snaps: UpchargeSnap[] = (input.upchargeIds ?? []).map((id) => {
      const u = upcharges.find((x) => x.id === id)
      if (!u) throw new CommandError('One of the extras is no longer available.')
      if (product) {
        if (u.sections.length && !u.sections.some((sec) => sec.id === product.sectionId)) throw new CommandError(`${u.name} does not apply to ${name}.`)
        if (u.products.length && !u.products.some((p) => p.id === product.id)) throw new CommandError(`${u.name} does not apply to ${name}.`)
      }
      return { name: u.name, kind: u.kind as 'amount' | 'percent', amount: u.amount, percentBps: u.percentBps, taxable: u.taxable }
    })
    const taxable = product ? (product.taxable === 'inherit' ? product.section.taxable : product.taxable === 'yes') : input.taxable !== false
    const line: PriceLine = {
      kind, quantity, unitPrice, weightGrams, reweighGrams: null, minimumWeightGrams: kind === 'weight' ? product?.minimumWeightGrams ?? 0 : 0,
      expressSurchargeBps: ctx.isExpress && !hasExpressPrice ? ctx.settings.expressSurchargePct * 100 : 0,
      upcharges: snaps, discountAmount: wholeAmount(input.discountAmount ?? 0, 'Discount'), taxable,
    }
    const base = lineBase(line, ctx.settings.weightUnit === 'kg' ? 'kg' : 'lb')
    if (line.discountAmount > base) throw new CommandError(`The discount on ${name} is more than its price.`)
    if (line.discountAmount * 10_000 > base * limitBps) approvals.push({ action: 'price_override', amount: line.discountAmount, summary: `${name}: discount above ${ctx.settings.overrideLimitPct}%` })

    const form = product?.requiresReleaseForm ?? null
    const releaseAcceptedBy = cleanText(input.releaseAcceptedBy, 120)
    const piecesPerUnit = kind === 'weight' ? 1 : product?.piecesPerUnit ?? 1
    lines.push({
      ...line, productId: product?.id ?? null, name, sectionKind, piecesPerUnit, listUnitPrice, overrideReason,
      notes: cleanText(input.notes, 1000), itemNotes: notePairs(input.itemNotes) as unknown as Json, pieces: (input.pieces ?? []).slice(0, 500), tasks,
      // Wash and fold is tracked per bag; everything else per physical piece.
      pieceCount: quantity * piecesPerUnit, garmentKind: kind === 'weight' ? 'bag' : 'piece',
      releaseFormText: form?.text ?? '', releaseAcceptedBy: form ? releaseAcceptedBy : '', needsRelease: Boolean(form && !releaseAcceptedBy),
      dueAt: input.dueAt ? new Date(input.dueAt) : null, isOutsourcedByDefault: product?.isOutsourcedByDefault ?? false, turnaroundDaysOverride: product?.turnaroundDaysOverride ?? null,
    })
    if (lines[lines.length - 1].dueAt && Number.isNaN(lines[lines.length - 1].dueAt!.getTime())) throw new CommandError('Choose a valid due date.')
  }
  return { lines, approvals }
}

/** Explicit choice by staff > business account > customer > route > store default for the channel (dossier 4.1). */
export async function resolvePriceList(db: Db, input: { priceListId?: string | null; account?: BusinessAccount | null; customer?: Customer | null; routePriceListId?: string | null; channel: string }) {
  const fallback = await db.priceList.findFirst({ where: { isActive: true, ...(input.channel === 'counter' || input.channel === 'account_portal' ? { isDefaultCounter: true } : { isDefaultDelivery: true }) } })
    ?? await db.priceList.findFirst({ where: { isActive: true, OR: [{ isDefaultCounter: true }, { isDefaultDelivery: true }] } })
    ?? await db.priceList.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } })
  if (!fallback) throw new CommandError('Add a price list in Setup first.')
  for (const id of [input.priceListId, input.account?.priceListId, input.customer?.priceListId, input.routePriceListId]) {
    if (!id) continue
    const list = await db.priceList.findUnique({ where: { id } })
    if (list?.isActive) return { priceList: list, fallbackList: fallback }
    if (id === input.priceListId) throw new CommandError('That price list is not available.')
  }
  return { priceList: fallback, fallbackList: fallback }
}

/** A promo code that can be used now by this customer, or a plain refusal. */
export async function resolvePromo(db: Db, code: string, customer: { id: string; orderCount: number } | null, exceptOrderId?: string): Promise<{ id: string; snap: PromoSnap }> {
  const promo = await db.promoCode.findUnique({ where: { code: code.trim().toUpperCase() } })
  const now = new Date()
  if (!promo || !promo.isActive) throw new CommandError('That promo code is not valid.')
  if (promo.startsAt && promo.startsAt > now) throw new CommandError('That promo code has not started yet.')
  if (promo.endsAt && promo.endsAt < now) throw new CommandError('That promo code has ended.')
  if (promo.maxUses != null && promo.usedCount >= promo.maxUses) throw new CommandError('That promo code has been used up.')
  if (promo.firstOrderOnly && customer && customer.orderCount > 0) throw new CommandError('That promo code is for a first order only.')
  if (promo.oncePerCustomer && customer) {
    const used = await db.order.count({ where: { customerId: customer.id, promoCodeId: promo.id, status: { not: 'cancelled' }, ...(exceptOrderId ? { id: { not: exceptOrderId } } : {}) } })
    if (used) throw new CommandError('You have already used that promo code.')
  }
  return { id: promo.id, snap: { code: promo.code, kind: promo.kind as 'percent' | 'amount', percentBps: promo.percentBps, amount: promo.amount, minimumSubtotalAmount: promo.minimumSubtotalAmount } }
}

const ROUNDING_STEP: Record<string, number> = { none: 0, '0.05': 5, '0.10': 10 }
export const cashRoundingStep = (settings: StoreSettings) => ROUNDING_STEP[settings.cashRounding] ?? 0

/** The pricing rules for a new order, copied from the store, the route and the customer. */
export function buildSnapshot(input: {
  settings: StoreSettings; channel: string; isExpress: boolean; customer: Customer | null; account: BusinessAccount | null
  route?: { deliveryFeeAmount: number | null; minimumAmount: number | null } | null; lockerFeeAmount?: number | null; promo: PromoSnap | null; firstOrder: boolean
}): PricingSnapshot {
  const { settings: s, channel } = input
  const delivery = channel === 'delivery' || channel === 'locker'
  const channelMinimum = channel === 'locker' ? s.lockerMinimumAmount : channel === 'delivery' ? input.route?.minimumAmount ?? s.deliveryMinimumAmount : s.counterMinimumAmount
  return {
    weightUnit: s.weightUnit === 'kg' ? 'kg' : 'lb',
    minimumAmount: Math.max(channelMinimum, input.isExpress ? s.expressMinimumAmount : 0),
    deliveryFeeAmount: delivery ? input.lockerFeeAmount ?? input.route?.deliveryFeeAmount ?? s.deliveryFeeAmount : 0,
    deliveryFeeFreeOverAmount: s.deliveryFeeFreeOverAmount,
    excludeDeliveryFeeFromDiscount: s.excludeDeliveryFeeFromDiscount,
    taxDeliveryFee: s.taxDeliveryFee,
    taxExpressFee: s.taxExpressFee,
    firstOrderDiscountBps: input.firstOrder ? s.firstOrderDiscountPct * 100 : 0,
    standingDiscountBps: input.account ? input.account.discountBps : input.customer?.standingDiscountBps ?? 0,
    promo: input.promo,
    nothingOutFeeAmount: 0,
    roundingStep: s.cashRoundingScope === 'all' ? cashRoundingStep(s) : 0,
  }
}

export const taxFor = (location: Location, customer: Customer | null, account: BusinessAccount | null, settings: StoreSettings) => ({
  taxRateBps: location.taxRateBps, taxName: location.taxName, pricesIncludeTax: settings.pricesIncludeTax, taxExempt: Boolean(account ? account.taxExempt : customer?.taxExempt),
})
